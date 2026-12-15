import {
  createSyncKVStore,
  deterministicJitterFactor,
  listPersistedResourceKeys,
  readPersistedRecord,
  removePersistedRecord,
  writePersistedRecord,
  type PersistedRecord,
} from './store';
import {
  createAbortController,
  createDefaultTransport,
  sha256HexUtf8,
  SyncHttpError,
} from './transport';

interface TimerGlobals {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const timerGlobals = globalThis as unknown as TimerGlobals;
import type {
  AnyResourceRef,
  CustomResourceDefinition,
  HttpResourceDefinition,
  KVStore,
  ParamsArgs,
  RefBuilder,
  RefreshOptions,
  ReleaseOverlay,
  ResourceData,
  ResourceDefinition,
  ResourceMap,
  ResourceParams,
  ResourceRef,
  ResourceRefOptions,
  ResourceState,
  SyncEngineOptions,
  SyncStatus,
  TriggerMap,
} from './types';

export function defineResource<TData, TParams = void>(
  definition: HttpResourceDefinition<TData, TParams>,
): HttpResourceDefinition<TData, TParams>;
export function defineResource<TData, TParams = void>(
  definition: CustomResourceDefinition<TData, TParams>,
): CustomResourceDefinition<TData, TParams>;
export function defineResource<TData, TParams = void>(
  definition: ResourceDefinition<TData, TParams>,
): ResourceDefinition<TData, TParams> {
  return definition;
}

/** Standalone helper for building a typed resource reference outside `screens`/`triggers`. */
export function ref<
  TResources extends ResourceMap,
  TName extends keyof TResources,
>(
  resource: TName,
  ...args: [ResourceParams<TResources[TName]>] extends [void]
    ? [params?: void, options?: ResourceRefOptions]
    : undefined extends ResourceParams<TResources[TName]>
      ? [params?: ResourceParams<TResources[TName]>, options?: ResourceRefOptions]
      : [params: ResourceParams<TResources[TName]>, options?: ResourceRefOptions]
): ResourceRef<TResources, TName> {
  const [params, options] = args;
  return {
    resource,
    params: params as ResourceParams<TResources[TName]>,
    force: options?.force,
  };
}

interface ActiveOverlay {
  id: string;
  createdAt: number;
  updater: (prev: any) => any;
  awaitingSyncAfter?: number;
}

interface EntryState {
  record: PersistedRecord | undefined;
  isSyncing: boolean;
  error: Error | null;
  revision: number;
  fetchSeq: number;
  overlays: ActiveOverlay[];
  cachedState?: ResourceState<any>;
  cachedRevision: number;
  cachedStaleAt?: number;
}

interface QueuedTask {
  key: string;
  priority: 'high' | 'low';
  group: string;
  run: () => Promise<void>;
  resolve: () => void;
  reject: (err: unknown) => void;
}

type TriggerPayload<THandler> = THandler extends (ctx: any, ref: any) => any
  ? []
  : THandler extends (ctx: any, ref: any, payload: infer P) => any
    ? undefined extends P
      ? [payload?: P]
      : [payload: P]
    : [];

export interface SyncEngine<
  TResources extends ResourceMap,
  TScreens extends string,
  TContext,
  TTriggers extends TriggerMap<TResources, TContext>,
> {
  /** Synchronously reads persisted data + active optimistic overlays for a resource. */
  get<TName extends keyof TResources>(
    resource: TName,
    ...args: ParamsArgs<ResourceParams<TResources[TName]>>
  ): ResourceState<ResourceData<TResources[TName]>>;

  /** Subscribes to visible changes (data, overlays, syncing, or error) for one resource key. */
  subscribe<TName extends keyof TResources>(
    resource: TName,
    params: ResourceParams<TResources[TName]>,
    listener: () => void,
  ): () => void;

  /** Manually refreshes a resource (respecting `minIntervalMs` unless `force: true`). */
  refresh<TName extends keyof TResources>(
    resource: TName,
    params: ResourceParams<TResources[TName]>,
    options?: RefreshOptions,
  ): Promise<void>;

  /** Updates the active screen and context, driving 1-hop prefetches and screen-scoped polling. */
  setScreen(screen: TScreens | null, ctx: TContext): void;

  /** Updates context for the current screen without treating it as a route exit. */
  setContext(ctx: TContext): void;

  /** Fires a typed event trigger defined in `options.triggers`. */
  emit<TTrigger extends keyof TTriggers>(
    trigger: TTrigger,
    ...args: TriggerPayload<TTriggers[TTrigger]>
  ): Promise<void>;

  /**
   * Layers a synchronous optimistic update over a resource so UI updates in <1 ms
   * and stale in-flight background polls never flicker the screen backwards.
   */
  applyOverlay<TName extends keyof TResources>(
    resource: TName,
    params: ResourceParams<TResources[TName]>,
    overlayId: string,
    updater: (
      prev: ResourceData<TResources[TName]> | undefined,
    ) => ResourceData<TResources[TName]>,
  ): ReleaseOverlay;

  /** Directly seeds/overwrites a persisted resource snapshot (useful for tests or push payloads). */
  setData<TName extends keyof TResources>(
    resource: TName,
    params: ResourceParams<TResources[TName]>,
    data: ResourceData<TResources[TName]>,
  ): void;

  /** Marks user interaction (defers imminent polls mid-touch; resumes idle-paused polls). */
  markUserActivity(): void;

  /** Pre-warms TCP/TLS/HTTP2 for an origin when using the native transport. */
  warmOrigin(origin: string): void;

  /** Removes persisted `'daily'` records whose `dailyKey` does not match `currentDateKey`. */
  pruneDaily(currentDateKey?: string): number;

  /** Clears all `'session'` (and optionally `'daily'`) cached data, e.g. on till sign-out. */
  clearSession(options?: { includeDaily?: boolean }): void;

  /** Returns global sync engine diagnostics. */
  getStatus(): SyncStatus;

  /** Subscribes to global sync status changes. */
  subscribeStatus(listener: () => void): () => void;

  /** Hooks into native app foreground/background transitions (e.g. `subscribeAppState`). */
  attachAppState(
    subscribeAppState: (listener: (state: 'active' | 'background') => void) => () => void,
  ): () => void;

  /** Hooks into native network reachability (e.g. `subscribeNetworkPath`). */
  attachNetworkPath(
    subscribeNetworkPath: (listener: (path: { status: string }) => void) => () => void,
  ): () => void;

  /** Cancels all timers, listeners, and in-flight requests. */
  destroy(): void;
}

function todayIsoDate(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function createSyncEngine<
  TResources extends ResourceMap,
  TScreens extends string = string,
  TContext = void,
  TTriggers extends TriggerMap<TResources, TContext> = TriggerMap<TResources, TContext>,
>(
  options: SyncEngineOptions<TResources, TScreens, TContext, TTriggers>,
): SyncEngine<TResources, TScreens, TContext, TTriggers> {
  const store: KVStore = options.store ?? createSyncKVStore(options.id);
  const transport = options.transport ?? createDefaultTransport();
  const now = options.now ?? (() => Date.now());
  const maxBgConcurrency = Math.max(1, options.maxBackgroundConcurrency ?? 2);
  const activeTouchCooldownMs = Math.max(0, options.activeTouchCooldownMs ?? 800);

  const entries = new Map<string, EntryState>();
  const keyListeners = new Map<string, Set<() => void>>();
  const statusListeners = new Set<() => void>();
  const inFlight = new Map<
    string,
    {
      promise: Promise<void>;
      requestId: string;
      group: string;
      controller?: ReturnType<typeof createAbortController>;
      startedAt: number;
    }
  >();

  let currentScreen: TScreens | null = null;
  let currentCtx: TContext | undefined = undefined;
  let hasContext = false;
  let pollTimer: unknown = null;
  let pollGeneration = 0;
  let pollPausedForIdle = false;
  let lastActivityAt = now();
  let isForeground = true;
  let isOnline = true;
  let destroyed = false;
  let activeBgCount = 0;
  let requestCounter = 0;
  let lastError: SyncStatus['lastError'] = null;
  let cachedStatus: SyncStatus | null = null;

  const bgQueue: QueuedTask[] = [];
  const boundRef: RefBuilder<TResources> = (resource, ...args) => {
    const [params, opts] = args;
    return {
      resource,
      params: params as ResourceParams<TResources[typeof resource]>,
      force: opts?.force,
    };
  };

  const emitStatus = (): void => {
    cachedStatus = null;
    for (const fn of statusListeners) fn();
  };

  const emitKey = (resourceKey: string): void => {
    const listeners = keyListeners.get(resourceKey);
    if (!listeners) return;
    for (const fn of listeners) fn();
  };

  const getOrLoadEntry = (resourceKey: string): EntryState => {
    let entry = entries.get(resourceKey);
    if (!entry) {
      entry = {
        record: readPersistedRecord(store, resourceKey),
        isSyncing: false,
        error: null,
        revision: 1,
        fetchSeq: 0,
        overlays: [],
        cachedRevision: 0,
      };
      entries.set(resourceKey, entry);
    }
    return entry;
  };

  const computeMergedData = <TData>(entry: EntryState): TData | undefined => {
    let value = entry.record?.data as TData | undefined;
    for (const ov of entry.overlays) {
      value = ov.updater(value);
    }
    return value;
  };

  const buildResourceState = <TData>(
    entry: EntryState,
    minIntervalMs: number,
  ): ResourceState<TData> => {
    const updatedAt = entry.record?.updatedAt ?? null;
    const isStale = updatedAt === null || now() - updatedAt >= minIntervalMs;

    if (
      entry.cachedState &&
      entry.cachedRevision === entry.revision &&
      entry.cachedState.meta.isStale === isStale
    ) {
      return entry.cachedState as ResourceState<TData>;
    }

    const state: ResourceState<TData> = {
      data: computeMergedData<TData>(entry),
      meta: {
        updatedAt,
        isSyncing: entry.isSyncing,
        isStale,
        hash: entry.record?.hash ?? '',
        etag: entry.record?.etag ?? '',
        error: entry.error,
        overlayCount: entry.overlays.length,
        revision: entry.revision,
      },
    };
    entry.cachedState = state;
    entry.cachedRevision = entry.revision;
    return state;
  };

  const pumpBgQueue = (): void => {
    if (destroyed) return;
    const policy = currentScreen ? options.screens?.[currentScreen] : undefined;
    if (policy?.pauseAllReads) return;

    while (activeBgCount < maxBgConcurrency && bgQueue.length > 0) {
      const task = bgQueue.shift()!;
      activeBgCount += 1;
      emitStatus();
      task
        .run()
        .then(task.resolve, task.reject)
        .finally(() => {
          activeBgCount -= 1;
          emitStatus();
          pumpBgQueue();
        });
    }
  };

  const cancelQueuedByGroup = (group: string): void => {
    for (let i = bgQueue.length - 1; i >= 0; i--) {
      if (bgQueue[i]!.group === group) {
        const [removed] = bgQueue.splice(i, 1);
        removed!.resolve();
      }
    }
    emitStatus();
  };

  const dropConfirmedOverlays = (entry: EntryState, fetchStartedAt: number): boolean => {
    const before = entry.overlays.length;
    if (before === 0) return false;
    entry.overlays = entry.overlays.filter(
      (ov) => ov.awaitingSyncAfter === undefined || fetchStartedAt < ov.awaitingSyncAfter,
    );
    return entry.overlays.length !== before;
  };

  const executeFetch = async <TName extends keyof TResources>(
    resourceName: TName,
    params: ResourceParams<TResources[TName]>,
    opts: RefreshOptions = {},
  ): Promise<void> => {
    if (destroyed) return;

    const def = options.resources[resourceName] as ResourceDefinition;
    if (!def) {
      throw new Error(`Unknown sync resource: ${String(resourceName)}`);
    }

    const resourceKey = def.key(params);
    const entry = getOrLoadEntry(resourceKey);
    const force = opts.force ?? false;

    if (!force && entry.record && now() - entry.record.updatedAt < def.minIntervalMs) {
      return;
    }

    const existing = inFlight.get(resourceKey);
    if (existing && !force) {
      return existing.promise;
    }

    if (existing && force) {
      transport.cancel(existing.requestId);
      existing.controller?.abort();
    }

    const requestId = `req-${++requestCounter}`;
    const group = opts.group ?? (currentScreen ? `screen:${currentScreen}` : 'manual');
    const startedAt = now();
    const mySeq = ++entry.fetchSeq;
    const isSilentBackground = opts.priority === 'low' && entry.record !== undefined;

    if (!isSilentBackground) {
      entry.isSyncing = true;
      entry.revision += 1;
      emitKey(resourceKey);
    }

    const controller = def.fetch ? createAbortController() : undefined;

    const run = async (): Promise<void> => {
      try {
        const partition = def.partition ?? 'session';
        const dailyKey =
          partition === 'daily' ? (def.dailyKey?.(params) ?? todayIsoDate(now())) : undefined;

        if (def.request) {
          const desc = def.request(params);
          const result = await transport.fetchIfChanged({
            requestId,
            group,
            url: desc.url,
            headers: desc.headers,
            timeoutMs: desc.timeoutMs,
            knownHash: entry.record?.hash,
            knownEtag: entry.record?.etag,
          });

          if (destroyed || entry.fetchSeq !== mySeq || result.cancelled) {
            return;
          }

          if (result.unchanged) {
            const overlaysChanged = dropConfirmedOverlays(entry, startedAt);
            const hadError = entry.error !== null;
            const wasSyncing = entry.isSyncing;
            entry.error = null;
            entry.isSyncing = false;
            if (entry.record) {
              entry.record = {
                ...entry.record,
                updatedAt: now(),
                etag: result.etag || entry.record.etag,
                hash: result.hash || entry.record.hash,
              };
              writePersistedRecord(store, resourceKey, entry.record);
            }
            // Silent unchanged background poll: 0 subscriber notifications, 0 re-renders.
            if (overlaysChanged || hadError || wasSyncing) {
              entry.revision += 1;
              emitKey(resourceKey);
            }
            return;
          }

          if (result.status < 200 || result.status > 299) {
            throw new SyncHttpError(result.status, result.body, desc.url);
          }

          const parse = def.parse ?? ((raw: string) => JSON.parse(raw));
          const parsedData = parse(result.body, params);

          const nextRecord: PersistedRecord = {
            v: 1,
            updatedAt: now(),
            hash: result.hash,
            etag: result.etag,
            partition,
            dailyKey,
            data: parsedData,
          };

          entry.record = nextRecord;
          entry.error = null;
          entry.isSyncing = false;
          dropConfirmedOverlays(entry, startedAt);
          writePersistedRecord(store, resourceKey, nextRecord);
          entry.revision += 1;
          emitKey(resourceKey);
          def.onUpdated?.(parsedData, params);
          return;
        }

        // Custom async fetcher path
        const data = await def.fetch!(params, {
          signal: controller!.signal,
          knownHash: entry.record?.hash,
          knownEtag: entry.record?.etag,
        });

        if (destroyed || entry.fetchSeq !== mySeq || controller!.signal.aborted) {
          return;
        }

        const serialized = JSON.stringify(data);
        const hash = await sha256HexUtf8(serialized);
        const unchanged = Boolean(entry.record?.hash && entry.record.hash === hash);
        const overlaysChanged = dropConfirmedOverlays(entry, startedAt);
        const hadError = entry.error !== null;
        const wasSyncing = entry.isSyncing;

        entry.error = null;
        entry.isSyncing = false;

        if (unchanged && entry.record) {
          entry.record = { ...entry.record, updatedAt: now() };
          writePersistedRecord(store, resourceKey, entry.record);
          if (overlaysChanged || hadError || wasSyncing) {
            entry.revision += 1;
            emitKey(resourceKey);
          }
          return;
        }

        const nextRecord: PersistedRecord = {
          v: 1,
          updatedAt: now(),
          hash,
          etag: '',
          partition,
          dailyKey,
          data,
        };
        entry.record = nextRecord;
        writePersistedRecord(store, resourceKey, nextRecord);
        entry.revision += 1;
        emitKey(resourceKey);
        def.onUpdated?.(data, params);
      } catch (err) {
        if (destroyed || entry.fetchSeq !== mySeq) return;
        if (controller?.signal.aborted) {
          entry.isSyncing = false;
          entry.revision += 1;
          emitKey(resourceKey);
          return;
        }
        const error = err instanceof Error ? err : new Error(String(err));
        entry.error = error;
        entry.isSyncing = false;
        entry.revision += 1;
        lastError = {
          resource: String(resourceName),
          key: resourceKey,
          error,
          at: now(),
        };
        emitKey(resourceKey);
        emitStatus();
        options.onError?.(error, {
          resource: resourceName as keyof TResources & string,
          key: resourceKey,
        });
      } finally {
        const cur = inFlight.get(resourceKey);
        if (cur?.requestId === requestId) {
          inFlight.delete(resourceKey);
        }
        if (entry.isSyncing && entry.fetchSeq === mySeq) {
          entry.isSyncing = false;
          entry.revision += 1;
          emitKey(resourceKey);
        }
        emitStatus();
      }
    };

    const promise = run();
    inFlight.set(resourceKey, { promise, requestId, group, controller, startedAt });
    emitStatus();
    return promise;
  };

  const scheduleRefresh = <TName extends keyof TResources>(
    resourceName: TName,
    params: ResourceParams<TResources[TName]>,
    opts: RefreshOptions = {},
  ): Promise<void> => {
    if (destroyed) return Promise.resolve();
    const def = options.resources[resourceName] as ResourceDefinition;
    const resourceKey = def.key(params);
    const entry = getOrLoadEntry(resourceKey);
    const force = opts.force ?? false;

    if (!force && entry.record && now() - entry.record.updatedAt < def.minIntervalMs) {
      return Promise.resolve();
    }

    // Never steal a background concurrency slot for a key that is already in flight.
    const existingFlight = inFlight.get(resourceKey);
    if (!force && existingFlight) {
      return existingFlight.promise;
    }

    if (opts.priority !== 'low') {
      return executeFetch(resourceName, params, opts);
    }

    const group = opts.group ?? (currentScreen ? `screen:${currentScreen}` : 'background');

    // Deduplicate already queued low-priority tasks for the same key.
    if (!force && bgQueue.some((t) => t.key === resourceKey)) {
      return Promise.resolve();
    }

    return new Promise<void>((resolve, reject) => {
      bgQueue.push({
        key: resourceKey,
        priority: 'low',
        group,
        run: () => executeFetch(resourceName, params, { ...opts, group }),
        resolve,
        reject,
      });
      emitStatus();
      pumpBgQueue();
    });
  };

  const runRefs = (
    refs: AnyResourceRef<TResources>[],
    priority: 'high' | 'low',
    group: string,
  ): Promise<void> =>
    Promise.all(
      refs.map((r) =>
        scheduleRefresh(r.resource, r.params, {
          force: r.force,
          priority,
          group,
        }),
      ),
    ).then(() => undefined);

  const clearPollTimer = (): void => {
    pollGeneration += 1;
    if (pollTimer !== null) {
      timerGlobals.clearTimeout(pollTimer);
      pollTimer = null;
    }
  };

  const computePollDelay = (everyMs: number, jitterRatio: number): number => {
    const clampedRatio = Math.max(0, Math.min(0.5, jitterRatio));
    if (clampedRatio === 0) return everyMs;
    const seed =
      hasContext && options.jitterSeed
        ? options.jitterSeed(currentCtx as TContext)
        : options.id;
    const factor = deterministicJitterFactor(seed, String(currentScreen ?? ''));
    return Math.max(250, Math.round(everyMs * (1 + factor * clampedRatio)));
  };

  const armPollLoop = (): void => {
    clearPollTimer();
    if (destroyed || !isForeground || !isOnline || !currentScreen || !hasContext) {
      return;
    }
    const policy = options.screens?.[currentScreen];
    if (!policy || policy.pauseAllReads || !policy.poll) return;

    const myGen = pollGeneration;
    const pollCfg = policy.poll;
    const screenAtArm = currentScreen;
    const delayMs = computePollDelay(pollCfg.everyMs, pollCfg.jitterRatio ?? 0.15);

    const scheduleNext = (waitMs: number): void => {
      if (destroyed || myGen !== pollGeneration) return;
      pollTimer = timerGlobals.setTimeout(() => {
        pollTimer = null;
        if (destroyed || myGen !== pollGeneration || currentScreen !== screenAtArm) return;
        if (!isForeground || !isOnline || !hasContext) return;

        // Pause polling if screen has been idle longer than `pauseAfterIdleMs`.
        if (
          pollCfg.pauseAfterIdleMs !== undefined &&
          now() - lastActivityAt >= pollCfg.pauseAfterIdleMs
        ) {
          pollPausedForIdle = true;
          emitStatus();
          return;
        }

        // Defer briefly if user is actively tapping/scrolling right now.
        const sinceTouch = now() - lastActivityAt;
        if (activeTouchCooldownMs > 0 && sinceTouch < activeTouchCooldownMs) {
          scheduleNext(activeTouchCooldownMs - sinceTouch + 25);
          return;
        }

        const targets = pollCfg.targets(currentCtx as TContext, boundRef);
        void runRefs(targets, 'low', `poll:${screenAtArm}`).finally(() => {
          if (myGen === pollGeneration && !pollPausedForIdle) {
            scheduleNext(computePollDelay(pollCfg.everyMs, pollCfg.jitterRatio ?? 0.15));
          }
        });
      }, waitMs);
    };

    scheduleNext(delayMs);
  };

  const cancelInFlightByGroup = (group: string): void => {
    for (const [, flight] of inFlight) {
      if (flight.group === group) {
        flight.controller?.abort();
      }
    }
    transport.cancelGroup(group);
  };

  const syncActiveScreen = (rearmPoll = true): void => {
    if (destroyed || !currentScreen || !hasContext) return;
    const policy = options.screens?.[currentScreen];
    if (!policy) return;

    if (policy.pauseAllReads) {
      clearPollTimer();
      return;
    }

    const screenGroup = `screen:${currentScreen}`;
    if (policy.needs) {
      void runRefs(policy.needs(currentCtx as TContext, boundRef), 'high', screenGroup);
    }
    if (policy.next) {
      void runRefs(policy.next(currentCtx as TContext, boundRef), 'low', screenGroup);
    }
    if (rearmPoll || (pollTimer === null && !pollPausedForIdle)) {
      armPollLoop();
    }
  };

  const setScreen = (screen: TScreens | null, ctx: TContext): void => {
    if (destroyed) return;
    const prevScreen = currentScreen;
    currentCtx = ctx;
    hasContext = true;

    if (prevScreen !== screen) {
      clearPollTimer();
      pollPausedForIdle = false;
      if (prevScreen !== null) {
        const prevGroup = `screen:${prevScreen}`;
        cancelQueuedByGroup(prevGroup);
        cancelQueuedByGroup(`poll:${prevScreen}`);
        cancelInFlightByGroup(prevGroup);
        cancelInFlightByGroup(`poll:${prevScreen}`);
      }
      currentScreen = screen;
      emitStatus();
    }

    if (screen === null) return;

    const policy = options.screens?.[screen];
    if (policy?.pauseAllReads) {
      clearPollTimer();
      bgQueue.splice(0, bgQueue.length);
      emitStatus();
      return;
    }

    syncActiveScreen(prevScreen !== screen);
  };

  const setContext = (ctx: TContext): void => {
    if (destroyed) return;
    currentCtx = ctx;
    hasContext = true;
    if (currentScreen !== null) {
      syncActiveScreen(false);
    }
  };

  const markUserActivity = (): void => {
    lastActivityAt = now();
    if (pollPausedForIdle && currentScreen !== null && hasContext) {
      pollPausedForIdle = false;
      emitStatus();
      const policy = options.screens?.[currentScreen];
      if (policy && !policy.pauseAllReads) {
        if (policy.poll) {
          void runRefs(
            policy.poll.targets(currentCtx as TContext, boundRef),
            'low',
            `poll:${currentScreen}`,
          );
        }
        if (policy.needs) {
          void runRefs(
            policy.needs(currentCtx as TContext, boundRef),
            'high',
            `screen:${currentScreen}`,
          );
        }
        armPollLoop();
      }
    }
  };

  const emit = async <TTrigger extends keyof TTriggers>(
    trigger: TTrigger,
    ...args: TriggerPayload<TTriggers[TTrigger]>
  ): Promise<void> => {
    if (destroyed || !hasContext) return;
    const handler = options.triggers?.[trigger];
    if (!handler) return;

    const policy = currentScreen ? options.screens?.[currentScreen] : undefined;
    const refs = handler(currentCtx as TContext, boundRef, (args as readonly unknown[])[0]);
    if (policy?.pauseAllReads) {
      // Only forced triggers run while a screen pauses background reads.
      const forced = refs.filter((r) => r.force);
      if (forced.length === 0) return;
      await runRefs(forced, 'high', `trigger:${String(trigger)}`);
      return;
    }

    await runRefs(refs, 'high', `trigger:${String(trigger)}`);
  };

  const applyOverlay = <TName extends keyof TResources>(
    resource: TName,
    params: ResourceParams<TResources[TName]>,
    overlayId: string,
    updater: (
      prev: ResourceData<TResources[TName]> | undefined,
    ) => ResourceData<TResources[TName]>,
  ): ReleaseOverlay => {
    const def = options.resources[resource] as ResourceDefinition;
    const resourceKey = def.key(params);
    const entry = getOrLoadEntry(resourceKey);

    const nextOverlay: ActiveOverlay = {
      id: overlayId,
      createdAt: now(),
      updater,
    };

    const existingIdx = entry.overlays.findIndex((ov) => ov.id === overlayId);
    if (existingIdx >= 0) {
      entry.overlays = [
        ...entry.overlays.slice(0, existingIdx),
        nextOverlay,
        ...entry.overlays.slice(existingIdx + 1),
      ];
    } else {
      entry.overlays = [...entry.overlays, nextOverlay];
    }

    entry.revision += 1;
    emitKey(resourceKey);

    return (releaseOpts) => {
      const idx = entry.overlays.findIndex((ov) => ov.id === overlayId);
      if (idx < 0) return;

      if (releaseOpts?.waitForNextSync) {
        const updated: ActiveOverlay = {
          ...entry.overlays[idx]!,
          awaitingSyncAfter: now(),
        };
        entry.overlays = [
          ...entry.overlays.slice(0, idx),
          updated,
          ...entry.overlays.slice(idx + 1),
        ];
        return;
      }

      entry.overlays = [
        ...entry.overlays.slice(0, idx),
        ...entry.overlays.slice(idx + 1),
      ];
      entry.revision += 1;
      emitKey(resourceKey);
    };
  };

  const setData = <TName extends keyof TResources>(
    resource: TName,
    params: ResourceParams<TResources[TName]>,
    data: ResourceData<TResources[TName]>,
  ): void => {
    const def = options.resources[resource] as ResourceDefinition;
    const resourceKey = def.key(params);
    const entry = getOrLoadEntry(resourceKey);
    const partition = def.partition ?? 'session';
    const record: PersistedRecord = {
      v: 1,
      updatedAt: now(),
      hash: '',
      etag: '',
      partition,
      dailyKey: partition === 'daily' ? (def.dailyKey?.(params) ?? todayIsoDate(now())) : undefined,
      data,
    };
    entry.record = record;
    entry.error = null;
    writePersistedRecord(store, resourceKey, record);
    entry.revision += 1;
    emitKey(resourceKey);
  };

  const pruneDaily = (currentDateKey = todayIsoDate(now())): number => {
    let pruned = 0;
    const allKeys = new Set<string>([
      ...listPersistedResourceKeys(store),
      ...entries.keys(),
    ]);

    for (const key of allKeys) {
      const entry = entries.get(key);
      const record = entry?.record ?? readPersistedRecord(store, key);
      if (record?.partition === 'daily' && record.dailyKey && record.dailyKey !== currentDateKey) {
        removePersistedRecord(store, key);
        if (entry) {
          entry.record = undefined;
          entry.revision += 1;
          emitKey(key);
        }
        pruned += 1;
      }
    }
    return pruned;
  };

  const clearSession = (clearOpts?: { includeDaily?: boolean }): void => {
    const includeDaily = clearOpts?.includeDaily ?? false;
    const allKeys = new Set<string>([
      ...listPersistedResourceKeys(store),
      ...entries.keys(),
    ]);

    for (const key of allKeys) {
      const entry = entries.get(key);
      const record = entry?.record ?? readPersistedRecord(store, key);
      const shouldDrop =
        !record ||
        record.partition === 'session' ||
        (includeDaily && record.partition === 'daily');

      if (shouldDrop) {
        removePersistedRecord(store, key);
        if (entry) {
          entry.record = undefined;
          entry.overlays = [];
          entry.error = null;
          entry.revision += 1;
          emitKey(key);
        }
      }
    }
  };

  const getStatus = (): SyncStatus => {
    if (cachedStatus) return cachedStatus;
    cachedStatus = {
      screen: currentScreen,
      activeRequests: inFlight.size,
      queuedRequests: bgQueue.length,
      isOnline,
      isForeground,
      isPausedForIdle: pollPausedForIdle,
      lastError,
    };
    return cachedStatus;
  };

  return {
    get: (resource, ...args) => {
      const def = options.resources[resource] as ResourceDefinition;
      const resourceKey = def.key(args[0]);
      const entry = getOrLoadEntry(resourceKey);
      return buildResourceState(entry, def.minIntervalMs);
    },

    subscribe: (resource, params, listener) => {
      const def = options.resources[resource] as ResourceDefinition;
      const resourceKey = def.key(params);
      let set = keyListeners.get(resourceKey);
      if (!set) {
        set = new Set();
        keyListeners.set(resourceKey, set);
      }
      set.add(listener);
      return () => {
        set?.delete(listener);
        if (set?.size === 0) keyListeners.delete(resourceKey);
      };
    },

    refresh: (resource, params, opts) => scheduleRefresh(resource, params, opts),

    setScreen,
    setContext,
    emit,
    applyOverlay,
    setData,
    markUserActivity,
    warmOrigin: (origin) => transport.warmOrigin?.(origin),
    pruneDaily,
    clearSession,
    getStatus,

    subscribeStatus: (listener) => {
      statusListeners.add(listener);
      return () => {
        statusListeners.delete(listener);
      };
    },

    attachAppState: (subscribeAppState) =>
      subscribeAppState((state) => {
        const nextForeground = state === 'active';
        if (nextForeground === isForeground) return;
        isForeground = nextForeground;
        emitStatus();
        if (isForeground) {
          lastActivityAt = now();
          pollPausedForIdle = false;
          syncActiveScreen();
        } else {
          clearPollTimer();
        }
      }),

    attachNetworkPath: (subscribeNetworkPath) =>
      subscribeNetworkPath((path) => {
        const nextOnline = path.status === 'online';
        if (nextOnline === isOnline) return;
        isOnline = nextOnline;
        emitStatus();
        if (isOnline) {
          syncActiveScreen();
        } else {
          clearPollTimer();
        }
      }),

    destroy: () => {
      destroyed = true;
      clearPollTimer();
      bgQueue.splice(0, bgQueue.length);
      for (const [, flight] of inFlight) {
        transport.cancel(flight.requestId);
        flight.controller?.abort();
      }
      inFlight.clear();
      keyListeners.clear();
      statusListeners.clear();
    },
  };
}
