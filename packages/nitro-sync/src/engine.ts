import {
  createSyncKVStore,
  deterministicJitterFactor,
  listPersistedResourceKeys,
  readPersistedRecord,
  removePersistedRecord,
  touchPersistedRecord,
  writePersistedRecord,
  type PersistedRecord,
} from './store';
import {
  createAbortController,
  createDefaultTransport,
  sha256HexUtf8,
  SyncCancelledError,
  SyncHttpError,
} from './transport';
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
  SyncRequestDescriptor,
  SyncStatus,
  TriggerMap,
} from './types';

interface TimerGlobals {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const timerGlobals = globalThis as unknown as TimerGlobals;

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
  awaitingFetchSeq?: number;
}

interface EntryState {
  record: PersistedRecord | undefined;
  isSyncing: boolean;
  error: Error | null;
  revision: number;
  dataRevision: number;
  mergedData: unknown;
  mergedDataRevision: number;
  fetchSeq: number;
  overlays: ActiveOverlay[];
  cachedState?: ResourceState<any>;
  cachedRevision: number;
}

interface InFlightRequest {
  promise: Promise<void>;
  requestId: string;
  group: string;
  seq: number;
  controller?: ReturnType<typeof createAbortController> | undefined;
  cancelled: boolean;
  /** `setData` brought newer data, so the response is dropped and the caller gets that data. */
  superseded: boolean;
  settled: boolean;
}

interface QueuedTask {
  key: string;
  priority: 'high' | 'low';
  group: string;
  promise: Promise<void>;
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
  /** Resolves the stable storage key for a resource + params without touching storage. */
  getKey<TName extends keyof TResources>(
    resource: TName,
    ...args: ParamsArgs<ResourceParams<TResources[TName]>>
  ): string;

  /** Synchronously reads persisted data + active optimistic overlays for a resource. */
  get<TName extends keyof TResources>(
    resource: TName,
    ...args: ParamsArgs<ResourceParams<TResources[TName]>>
  ): ResourceState<ResourceData<TResources[TName]>>;

  /** Returns true when a resource has never synced or is older than its `minIntervalMs`. */
  isStale<TName extends keyof TResources>(
    resource: TName,
    ...args: ParamsArgs<ResourceParams<TResources[TName]>>
  ): boolean;

  /** Returns the latest epoch ms when this resource synced or confirmed unchanged (even silently). */
  getLastSyncAt<TName extends keyof TResources>(
    resource: TName,
    ...args: ParamsArgs<ResourceParams<TResources[TName]>>
  ): number | null;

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

  /**
   * Directly seeds/overwrites a persisted resource snapshot (useful for tests or push payloads).
   * A request that is still running can't replace it. Its caller gets this data instead.
   */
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
  const attachedUnsubs: Array<() => void> = [];
  const inFlight = new Map<string, InFlightRequest>();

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
  /** A time in the future was saved while the clock was wrong, so the data's real age is unknown. */
  const isFresh = (updatedAt: number, minIntervalMs: number): boolean => {
    const age = now() - updatedAt;
    return age >= 0 && age < minIntervalMs;
  };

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

  const addEntry = (resourceKey: string, record: PersistedRecord | undefined): EntryState => {
    const entry: EntryState = {
      record,
      isSyncing: false,
      error: null,
      revision: 1,
      dataRevision: 1,
      mergedData: record?.data,
      mergedDataRevision: 1,
      fetchSeq: 0,
      overlays: [],
      cachedRevision: 0,
    };
    entries.set(resourceKey, entry);
    return entry;
  };

  const getOrLoadEntry = (resourceKey: string): EntryState =>
    entries.get(resourceKey) ?? addEntry(resourceKey, readPersistedRecord(store, resourceKey));

  for (const [resourceKey, record] of options.initialRecords ?? []) addEntry(resourceKey, record);

  const getMergedData = <TData>(entry: EntryState): TData | undefined => {
    if (entry.mergedDataRevision === entry.dataRevision) {
      return entry.mergedData as TData | undefined;
    }
    let value = entry.record?.data as TData | undefined;
    for (const ov of entry.overlays) {
      value = ov.updater(value);
    }
    entry.mergedData = value;
    entry.mergedDataRevision = entry.dataRevision;
    return value;
  };

  const notifyCommit = (resourceKey: string, entry: EntryState, persisted: boolean): void => {
    if (!options.onCommit) return;
    options.onCommit({
      key: resourceKey,
      data: getMergedData(entry),
      updatedAt: entry.record?.updatedAt ?? null,
      hash: entry.record?.hash ?? '',
      persisted,
    });
  };

  // Strictly pure with respect to `entry.revision` so React's `useSyncExternalStore`
  // never observes tearing or unstable snapshot references.
  const buildResourceState = <TData>(entry: EntryState): ResourceState<TData> => {
    if (entry.cachedState && entry.cachedRevision === entry.revision) {
      return entry.cachedState as ResourceState<TData>;
    }
    const state: ResourceState<TData> = {
      data: getMergedData<TData>(entry),
      meta: {
        updatedAt: entry.record?.updatedAt ?? null,
        isSyncing: entry.isSyncing,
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

  const drainBgQueue = (predicate?: (task: QueuedTask) => boolean): void => {
    let changed = false;
    for (let i = bgQueue.length - 1; i >= 0; i--) {
      if (!predicate || predicate(bgQueue[i]!)) {
        const [removed] = bgQueue.splice(i, 1);
        removed!.resolve();
        changed = true;
      }
    }
    if (changed) emitStatus();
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

  const isConfirmedBy = (overlay: ActiveOverlay, fetchSeq: number): boolean =>
    overlay.awaitingFetchSeq !== undefined && fetchSeq > overlay.awaitingFetchSeq;

  const dropConfirmedOverlays = (entry: EntryState, completedSeq: number): boolean => {
    const before = entry.overlays.length;
    if (before === 0) return false;
    entry.overlays = entry.overlays.filter((ov) => !isConfirmedBy(ov, completedSeq));
    return entry.overlays.length !== before;
  };

  const cancelFlightByKey = (resourceKey: string): void => {
    const flight = inFlight.get(resourceKey);
    if (!flight) return;
    flight.cancelled = true;
    inFlight.delete(resourceKey);
    const entry = entries.get(resourceKey);
    if (entry && entry.fetchSeq === flight.seq) {
      entry.fetchSeq += 1;
      if (entry.isSyncing) {
        entry.isSyncing = false;
        entry.revision += 1;
        emitKey(resourceKey);
      }
    }
    transport.cancel(flight.requestId);
    flight.controller?.abort();
    emitStatus();
  };

  const cancelInFlightByGroup = (
    group: string,
    promoteKeys?: { keys: Set<string>; nextGroup: string },
  ): void => {
    let promotedAny = false;
    const toCancel: InFlightRequest[] = [];

    for (const [key, flight] of inFlight) {
      if (flight.group !== group) continue;
      if (promoteKeys && promoteKeys.keys.has(key)) {
        // Destination screen also needs this exact in-flight resource: keep it warm!
        flight.group = promoteKeys.nextGroup;
        promotedAny = true;
      } else {
        toCancel.push(flight);
      }
    }

    for (const flight of toCancel) {
      flight.cancelled = true;
      // Remove synchronously BEFORE calling transport.cancel so destination screen
      // can immediately start a fresh fetch instead of joining a cancelled flight.
      for (const [key, cur] of inFlight) {
        if (cur === flight) {
          inFlight.delete(key);
          const entry = entries.get(key);
          if (entry && entry.fetchSeq === flight.seq) {
            entry.fetchSeq += 1;
            if (entry.isSyncing) {
              entry.isSyncing = false;
              entry.revision += 1;
              emitKey(key);
            }
          }
          break;
        }
      }
      flight.controller?.abort();
      if (promotedAny) {
        transport.cancel(flight.requestId);
      }
    }

    if (!promotedAny) {
      transport.cancelGroup(group);
    }

    if (toCancel.length > 0) {
      emitStatus();
    }
  };

  const executeFetch = <TName extends keyof TResources>(
    resourceName: TName,
    params: ResourceParams<TResources[TName]>,
    opts: RefreshOptions = {},
    isSecondTry = false,
  ): Promise<void> => {
    if (destroyed) return Promise.resolve();

    const def = options.resources[resourceName] as ResourceDefinition;
    if (!def) {
      return Promise.reject(new Error(`Unknown sync resource: ${String(resourceName)}`));
    }

    const resourceKey = def.key(params);
    const entry = getOrLoadEntry(resourceKey);
    const force = opts.force ?? false;

    if (opts.signal?.aborted) {
      return opts.throwOnCancel ? Promise.reject(new SyncCancelledError()) : Promise.resolve();
    }

    if (!force && entry.record && isFresh(entry.record.updatedAt, def.minIntervalMs)) {
      return Promise.resolve();
    }

    const existing = inFlight.get(resourceKey);
    if (existing && !existing.cancelled && !force) {
      return existing.promise;
    }

    if (existing) {
      cancelFlightByKey(resourceKey);
    }

    // Clear any stale queued background task for this key now that an active fetch is starting.
    drainBgQueue((t) => t.key === resourceKey);

    const requestId = `req-${++requestCounter}`;
    const group = opts.group ?? (currentScreen ? `screen:${currentScreen}` : 'manual');
    const mySeq = ++entry.fetchSeq;
    const isSilentBackground = opts.priority === 'low' && entry.record !== undefined;
    const controller = def.fetch ? createAbortController() : undefined;

    if (!isSilentBackground) {
      entry.isSyncing = true;
      entry.revision += 1;
      emitKey(resourceKey);
    }

    // Register flight BEFORE running async body so a synchronous throw in def.request/def.fetch
    // never leaves a stale settled entry stuck in `inFlight`.
    const flight: InFlightRequest = {
      promise: Promise.resolve(),
      requestId,
      group,
      seq: mySeq,
      controller,
      cancelled: false,
      superseded: false,
      settled: false,
    };
    inFlight.set(resourceKey, flight);
    emitStatus();

    const onCallerAbort = (): void => {
      if (inFlight.get(resourceKey) === flight) {
        cancelFlightByKey(resourceKey);
      } else {
        flight.cancelled = true;
        transport.cancel(requestId);
        controller?.abort();
      }
    };
    opts.signal?.addEventListener?.('abort', onCallerAbort, { once: true });

    let postCommitUpdatedData: { data: unknown } | null = null;
    let shouldNotifyKey = false;
    let commitEventPersisted: boolean | null = null;
    let cancelledResult = false;

    /** Says whether the response may no longer be used. */
    const isObsolete = (transportCancelled = false): boolean => {
      cancelledResult = destroyed || flight.cancelled || entry.fetchSeq !== mySeq;
      if (cancelledResult) return true;
      if (flight.superseded) {
        // Pushes come faster than the server answers, so they win over the overlay.
        if (isSecondTry && dropConfirmedOverlays(entry, mySeq)) {
          entry.dataRevision += 1;
          entry.revision += 1;
          shouldNotifyKey = true;
          commitEventPersisted = true;
        }
        return true;
      }
      cancelledResult = transportCancelled || Boolean(controller?.signal.aborted);
      return cancelledResult;
    };

    const run = async (): Promise<void> => {
      try {
        const partition = def.partition ?? 'session';
        const dailyKey =
          partition === 'daily' ? (def.dailyKey?.(params) ?? todayIsoDate(now())) : undefined;

        if (def.request) {
          const descOrPromise = def.request(params);
          const desc =
            typeof (descOrPromise as PromiseLike<SyncRequestDescriptor>).then === 'function'
              ? await descOrPromise
              : (descOrPromise as SyncRequestDescriptor);
          if (isObsolete(false)) {
            return;
          }
          const result = await transport.fetchIfChanged({
            requestId,
            group,
            url: desc.url,
            method: desc.method,
            body: desc.body,
            headers: desc.headers,
            timeoutMs: desc.timeoutMs,
            knownHash: entry.record?.hash,
            knownEtag: entry.record?.etag,
          });

          if (isObsolete(result.cancelled)) {
            // Nothing to store.
          } else if (result.unchanged) {
            const overlaysChanged = dropConfirmedOverlays(entry, mySeq);
            const hadError = entry.error !== null;
            const wasSyncing = entry.isSyncing;
            entry.error = null;
            entry.isSyncing = false;
            if (entry.record) {
              const previousHash = entry.record.hash;
              entry.record = {
                ...entry.record,
                updatedAt: now(),
                etag: result.etag || entry.record.etag,
                hash: result.hash || previousHash,
              };
              touchPersistedRecord(store, resourceKey, previousHash, entry.record);
            }
            if (overlaysChanged) {
              entry.dataRevision += 1;
              commitEventPersisted = true;
            }
            // Silent unchanged background poll: 0 subscriber notifications, 0 re-renders.
            if (overlaysChanged || hadError || wasSyncing) {
              entry.revision += 1;
              shouldNotifyKey = true;
            }
          } else if (result.status < 200 || result.status > 299) {
            throw new SyncHttpError(result.status, result.body, desc.url);
          } else {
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
            dropConfirmedOverlays(entry, mySeq);
            writePersistedRecord(store, resourceKey, nextRecord);
            entry.dataRevision += 1;
            entry.revision += 1;
            shouldNotifyKey = true;
            commitEventPersisted = true;
            postCommitUpdatedData = { data: parsedData };
          }
        } else {
          // Custom async fetcher path
          const data = await def.fetch!(params, {
            signal: controller!.signal,
            knownHash: entry.record?.hash,
            knownEtag: entry.record?.etag,
          });

          if (!isObsolete()) {
            const serialized = JSON.stringify(data) ?? 'null';
            const hash = await sha256HexUtf8(serialized);

            // Re-check sequence/abort after async hashing so superseded/cleared fetches never commit.
            if (!isObsolete()) {
              const unchanged = Boolean(entry.record?.hash && entry.record.hash === hash);
              const overlaysChanged = dropConfirmedOverlays(entry, mySeq);
              const hadError = entry.error !== null;
              const wasSyncing = entry.isSyncing;

              entry.error = null;
              entry.isSyncing = false;

              if (unchanged && entry.record) {
                entry.record = { ...entry.record, updatedAt: now() };
                touchPersistedRecord(store, resourceKey, hash, entry.record);
                if (overlaysChanged) {
                  entry.dataRevision += 1;
                  commitEventPersisted = true;
                }
                if (overlaysChanged || hadError || wasSyncing) {
                  entry.revision += 1;
                  shouldNotifyKey = true;
                }
              } else {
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
                entry.dataRevision += 1;
                entry.revision += 1;
                shouldNotifyKey = true;
                commitEventPersisted = true;
                postCommitUpdatedData = { data };
              }
            }
          }
        }
      } catch (err) {
        if (!isObsolete()) {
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
          shouldNotifyKey = true;
          emitStatus();
          options.onError?.(error, {
            resource: resourceName as keyof TResources & string,
            key: resourceKey,
          });
        }
      } finally {
        flight.settled = true;
        opts.signal?.removeEventListener?.('abort', onCallerAbort);
        if (inFlight.get(resourceKey) === flight) {
          inFlight.delete(resourceKey);
        }
        if (!destroyed && entry.isSyncing && entry.fetchSeq === mySeq) {
          entry.isSyncing = false;
          entry.revision += 1;
          shouldNotifyKey = true;
        }
        emitStatus();
      }

      // Run subscriber/commit/onUpdated hooks OUTSIDE the fetch catch so callback errors
      // never overwrite a successfully persisted snapshot with `entry.error`.
      if (commitEventPersisted !== null && !destroyed) {
        try {
          notifyCommit(resourceKey, entry, commitEventPersisted);
        } catch (cbErr) {
          options.onError?.(cbErr instanceof Error ? cbErr : new Error(String(cbErr)), {
            resource: resourceName as keyof TResources & string,
            key: resourceKey,
          });
        }
      }
      if (shouldNotifyKey && !destroyed) {
        emitKey(resourceKey);
      }
      if (postCommitUpdatedData && !destroyed) {
        try {
          def.onUpdated?.(postCommitUpdatedData.data, params);
        } catch (cbErr) {
          options.onError?.(cbErr instanceof Error ? cbErr : new Error(String(cbErr)), {
            resource: resourceName as keyof TResources & string,
            key: resourceKey,
          });
        }
      }
      if (cancelledResult && opts.throwOnCancel) {
        throw new SyncCancelledError();
      }
      // An overlay that waited for this request would cover newer data until the next one, so ask again.
      if (flight.superseded && !cancelledResult && entry.overlays.some((ov) => isConfirmedBy(ov, mySeq))) {
        const again = { force: true, priority: opts.priority, group: flight.group };
        void executeFetch(resourceName, params, again, true);
      }
    };

    const promise = run();
    flight.promise = promise;
    if (flight.settled && inFlight.get(resourceKey) === flight) {
      inFlight.delete(resourceKey);
      emitStatus();
    }
    return promise;
  };

  const scheduleRefresh = <TName extends keyof TResources>(
    resourceName: TName,
    params: ResourceParams<TResources[TName]>,
    opts: RefreshOptions = {},
  ): Promise<void> => {
    if (destroyed) return Promise.resolve();
    const def = options.resources[resourceName] as ResourceDefinition;
    if (!def) {
      return Promise.reject(new Error(`Unknown sync resource: ${String(resourceName)}`));
    }
    const resourceKey = def.key(params);
    const entry = getOrLoadEntry(resourceKey);
    const force = opts.force ?? false;

    if (opts.signal?.aborted) {
      return opts.throwOnCancel ? Promise.reject(new SyncCancelledError()) : Promise.resolve();
    }

    if (!force && entry.record && isFresh(entry.record.updatedAt, def.minIntervalMs)) {
      return Promise.resolve();
    }

    // Never steal a background concurrency slot for a key that is already in flight.
    const existingFlight = inFlight.get(resourceKey);
    if (!force && existingFlight && !existingFlight.cancelled) {
      return existingFlight.promise;
    }

    if (opts.priority !== 'low') {
      return executeFetch(resourceName, params, opts);
    }

    const group = opts.group ?? (currentScreen ? `screen:${currentScreen}` : 'background');

    // Deduplicate already queued low-priority tasks and share their real completion promise.
    const existingQueued = bgQueue.find((t) => t.key === resourceKey);
    if (!force && existingQueued) {
      return existingQueued.promise;
    }

    let resolveTask!: () => void;
    let rejectTask!: (err: unknown) => void;
    const taskPromise = new Promise<void>((resolve, reject) => {
      resolveTask = resolve;
      rejectTask = reject;
    });

    bgQueue.push({
      key: resourceKey,
      priority: 'low',
      group,
      promise: taskPromise,
      run: () => executeFetch(resourceName, params, { ...opts, group }),
      resolve: resolveTask,
      reject: rejectTask,
    });
    emitStatus();
    pumpBgQueue();
    return taskPromise;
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

        if (
          pollCfg.pauseAfterIdleMs !== undefined &&
          now() - lastActivityAt >= pollCfg.pauseAfterIdleMs
        ) {
          pollPausedForIdle = true;
          emitStatus();
          return;
        }

        // Guard against backward wall-clock jumps (`sinceTouch < 0`).
        const sinceTouch = now() - lastActivityAt;
        if (activeTouchCooldownMs > 0 && sinceTouch >= 0 && sinceTouch < activeTouchCooldownMs) {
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

  const syncActiveScreen = (rearmPoll = true): void => {
    if (destroyed || !isForeground || !isOnline || !currentScreen || !hasContext) return;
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

  const computeScreenKeys = (screen: TScreens | null, ctx: TContext): Set<string> => {
    const keys = new Set<string>();
    if (screen === null) return keys;
    const policy = options.screens?.[screen];
    if (!policy || policy.pauseAllReads) return keys;
    for (const refList of [policy.needs?.(ctx, boundRef), policy.next?.(ctx, boundRef)]) {
      if (!refList) continue;
      for (const r of refList) {
        const def = options.resources[r.resource] as ResourceDefinition | undefined;
        if (def) keys.add(def.key(r.params));
      }
    }
    return keys;
  };

  const setScreen = (screen: TScreens | null, ctx: TContext): void => {
    if (destroyed) return;
    const prevScreen = currentScreen;
    const prevPaused = prevScreen ? Boolean(options.screens?.[prevScreen]?.pauseAllReads) : false;
    currentCtx = ctx;
    hasContext = true;

    if (prevScreen !== screen) {
      clearPollTimer();
      pollPausedForIdle = false;
      if (prevScreen !== null) {
        const prevGroup = `screen:${prevScreen}`;
        const nextPolicy = screen !== null ? options.screens?.[screen] : undefined;
        const keepKeys = nextPolicy?.pauseAllReads ? undefined : computeScreenKeys(screen, ctx);
        const promote =
          keepKeys && keepKeys.size > 0 && screen !== null
            ? { keys: keepKeys, nextGroup: `screen:${screen}` }
            : undefined;

        drainBgQueue((t) => t.group === prevGroup || t.group === `poll:${prevScreen}`);
        cancelInFlightByGroup(prevGroup, promote);
        cancelInFlightByGroup(`poll:${prevScreen}`, promote);
      }
      currentScreen = screen;
      emitStatus();
    }

    if (screen === null) {
      if (prevPaused) pumpBgQueue();
      return;
    }

    const policy = options.screens?.[screen];
    if (policy?.pauseAllReads) {
      clearPollTimer();
      drainBgQueue();
      return;
    }

    if (prevPaused) pumpBgQueue();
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
    if (destroyed) return;
    lastActivityAt = now();
    if (!isForeground || !isOnline) return;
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
    if (destroyed || !hasContext || !isOnline) return;
    const handler = options.triggers?.[trigger];
    if (!handler) return;

    const policy = currentScreen ? options.screens?.[currentScreen] : undefined;
    const refs = handler(currentCtx as TContext, boundRef, (args as readonly unknown[])[0]);
    if (policy?.pauseAllReads) {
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

    entry.dataRevision += 1;
    entry.revision += 1;
    notifyCommit(resourceKey, entry, false);
    emitKey(resourceKey);

    return (releaseOpts) => {
      // Match by exact overlay instance identity so replacing an overlayId never lets
      // an older release closure clobber the newer overlay.
      const idx = entry.overlays.indexOf(nextOverlay);
      if (idx < 0) return;

      if (releaseOpts?.waitForNextSync) {
        // Monotonic fetchSeq guard: only a fetch started *strictly after* release can drop this overlay.
        nextOverlay.awaitingFetchSeq = entry.fetchSeq;
        return;
      }

      entry.overlays = [
        ...entry.overlays.slice(0, idx),
        ...entry.overlays.slice(idx + 1),
      ];
      entry.dataRevision += 1;
      entry.revision += 1;
      notifyCommit(resourceKey, entry, false);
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
    const flight = inFlight.get(resourceKey);
    if (flight) {
      flight.superseded = true;
      transport.cancel(flight.requestId);
      flight.controller?.abort();
    }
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
    entry.dataRevision += 1;
    entry.revision += 1;
    notifyCommit(resourceKey, entry, true);
    emitKey(resourceKey);
  };

  const dropKey = (key: string): void => {
    // Cancel any queued or in-flight fetches BEFORE clearing so old responses can never write back.
    drainBgQueue((t) => t.key === key);
    cancelFlightByKey(key);
    removePersistedRecord(store, key);

    if (lastError?.key === key) {
      lastError = null;
      emitStatus();
    }

    const entry = entries.get(key);
    if (entry) {
      entry.fetchSeq += 1;
      entry.record = undefined;
      entry.overlays = [];
      entry.error = null;
      entry.isSyncing = false;
      entry.dataRevision += 1;
      entry.revision += 1;
      notifyCommit(key, entry, false);
      emitKey(key);
      if (!keyListeners.has(key) && !inFlight.has(key)) {
        entries.delete(key);
      }
    }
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
        dropKey(key);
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
      ...inFlight.keys(),
    ]);

    for (const key of allKeys) {
      const entry = entries.get(key);
      const record = entry?.record ?? readPersistedRecord(store, key);
      const shouldDrop =
        !record ||
        record.partition === 'session' ||
        (includeDaily && record.partition === 'daily');

      if (shouldDrop) {
        dropKey(key);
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
    getKey: (resource, ...args) => {
      const def = options.resources[resource] as ResourceDefinition;
      return def.key(args[0]);
    },

    get: (resource, ...args) => {
      const def = options.resources[resource] as ResourceDefinition;
      const resourceKey = def.key(args[0]);
      const entry = getOrLoadEntry(resourceKey);
      return buildResourceState(entry);
    },

    isStale: (resource, ...args) => {
      const def = options.resources[resource] as ResourceDefinition;
      const resourceKey = def.key(args[0]);
      const entry = getOrLoadEntry(resourceKey);
      const updatedAt = entry.record?.updatedAt ?? null;
      return updatedAt === null || !isFresh(updatedAt, def.minIntervalMs);
    },

    getLastSyncAt: (resource, ...args) => {
      const def = options.resources[resource] as ResourceDefinition;
      const resourceKey = def.key(args[0]);
      const entry = getOrLoadEntry(resourceKey);
      return entry.record?.updatedAt ?? null;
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

    attachAppState: (subscribeAppState) => {
      const unsub = subscribeAppState((state) => {
        if (destroyed) return;
        const nextForeground = state === 'active';
        if (nextForeground === isForeground) return;
        isForeground = nextForeground;
        if (isForeground) {
          lastActivityAt = now();
          pollPausedForIdle = false;
          emitStatus();
          syncActiveScreen();
        } else {
          clearPollTimer();
          emitStatus();
        }
      });
      attachedUnsubs.push(unsub);
      return unsub;
    },

    attachNetworkPath: (subscribeNetworkPath) => {
      const unsub = subscribeNetworkPath((path) => {
        if (destroyed) return;
        const nextOnline = path.status === 'online';
        if (nextOnline === isOnline) return;
        isOnline = nextOnline;
        emitStatus();
        if (isOnline) {
          syncActiveScreen();
        } else {
          clearPollTimer();
        }
      });
      attachedUnsubs.push(unsub);
      return unsub;
    },

    destroy: () => {
      destroyed = true;
      clearPollTimer();
      drainBgQueue();
      for (const unsub of attachedUnsubs.splice(0, attachedUnsubs.length)) {
        try {
          unsub();
        } catch {
          /* ignore listener teardown errors */
        }
      }
      for (const [key] of Array.from(inFlight)) {
        cancelFlightByKey(key);
      }
      inFlight.clear();
      entries.clear();
      keyListeners.clear();
      statusListeners.clear();
    },
  };
}
