import { createSyncEngine, defineResource, type SyncEngine } from './engine';
import {
  createSyncKVStore,
  listPersistedResourceKeys,
  readPersistedRecord,
  type PersistedRecord,
} from './store';
import type {
  CustomResourceDefinition,
  HttpResourceDefinition,
  KVStore,
  ParamsArgs,
  RefreshOptions,
  ReleaseOverlay,
  ResourceData,
  ResourceFetchContext,
  ResourceMap,
  ResourceParams,
  ResourcePartition,
  ResourceState,
  ScreenPolicy,
  SyncAbortSignal,
  SyncRequestDescriptor,
  SyncStatus,
  SyncTransport,
  TriggerMap,
} from './types';

export type TanStackQueryKey = readonly unknown[];

export interface TanStackQueryFunctionContext<TQueryKey extends TanStackQueryKey = TanStackQueryKey> {
  queryKey: TQueryKey;
  signal: SyncAbortSignal;
  meta?: Record<string, unknown>;
}

export interface TanStackSetDataOptions {
  updatedAt?: number;
}

/**
 * Minimal structural interface matching `@tanstack/query-core` / `@tanstack/react-query` v5
 * `QueryClient`, keeping `@hanskristoffer/nitro-sync/tanstack` zero-dependency and
 * DOM-less Hermes safe.
 */
export interface TanStackQueryClientLike {
  getQueryData<TData = unknown>(queryKey: TanStackQueryKey): TData | undefined;
  setQueryData<TData = unknown>(
    queryKey: TanStackQueryKey,
    updater: TData | undefined | ((oldData: TData | undefined) => TData | undefined),
    options?: TanStackSetDataOptions,
  ): TData | undefined;
  cancelQueries?(filters?: { queryKey?: TanStackQueryKey; exact?: boolean }): Promise<void>;
  removeQueries?(filters?: { queryKey?: TanStackQueryKey; exact?: boolean }): void;
}

export interface TanStackHttpQueryDefinition<
  TData,
  TParams = void,
  TQueryKey extends TanStackQueryKey = TanStackQueryKey,
> {
  /** TanStack Query key tuple (e.g. `(p) => ['catalog', p.date] as const`). */
  queryKey: (params: TParams) => TQueryKey;
  /** Optional explicit KV storage key (defaults to `JSON.stringify(queryKey(params))`). */
  key?: (params: TParams) => string;
  /** Minimum ms between automatic refreshes (`staleTime` in TanStack Query). */
  minIntervalMs: number;
  /** Persistence partition (`'daily'`, `'session'`, or `'forever'`). */
  partition?: ResourcePartition;
  /** Optional date tag extractor for `'daily'` pruning. */
  dailyKey?: (params: TParams) => string;
  /** HTTP request descriptor — runs natively off-thread in `HanzioSync` with ETag + SHA-256 skip. */
  request: (params: TParams) => SyncRequestDescriptor;
  /** Parses UTF-8 response body (defaults to `JSON.parse`). Never called when bytes are unchanged. */
  parse?: (rawBody: string, params: TParams) => TData;
  /** Runs after fresh data is committed (e.g. image preloading). */
  onUpdated?: (data: TData, params: TParams) => void;
  fetch?: undefined;
}

export interface TanStackCustomQueryDefinition<
  TData,
  TParams = void,
  TQueryKey extends TanStackQueryKey = TanStackQueryKey,
> {
  queryKey: (params: TParams) => TQueryKey;
  key?: (params: TParams) => string;
  minIntervalMs: number;
  partition?: ResourcePartition;
  dailyKey?: (params: TParams) => string;
  fetch: (params: TParams, ctx: ResourceFetchContext) => Promise<TData>;
  onUpdated?: (data: TData, params: TParams) => void;
  request?: undefined;
  parse?: undefined;
}

export type TanStackQueryDefinition<
  TData = unknown,
  TParams = any,
  TQueryKey extends TanStackQueryKey = TanStackQueryKey,
> =
  | TanStackHttpQueryDefinition<TData, TParams, TQueryKey>
  | TanStackCustomQueryDefinition<TData, TParams, TQueryKey>;

export type TanStackQueryMap = Record<string, TanStackQueryDefinition<any, any, any>>;

type QueryData<TDef> =
  TDef extends TanStackQueryDefinition<infer TData, any, any> ? TData : never;

type QueryParams<TDef> =
  TDef extends TanStackQueryDefinition<any, infer TParams, any> ? TParams : never;

type QueryKeyOf<TDef> =
  TDef extends TanStackQueryDefinition<any, any, infer TKey> ? TKey : TanStackQueryKey;

type QueriesAsResourceMap<TQueries extends TanStackQueryMap> = {
  [K in keyof TQueries]: TQueries[K] extends TanStackHttpQueryDefinition<infer TData, infer TParams, any>
    ? HttpResourceDefinition<TData, TParams>
    : TQueries[K] extends TanStackCustomQueryDefinition<infer TData, infer TParams, any>
      ? CustomResourceDefinition<TData, TParams>
      : never;
};

export interface SyncedTanStackQueryOptions<
  TData,
  TQueryKey extends TanStackQueryKey = TanStackQueryKey,
> {
  queryKey: TQueryKey;
  queryFn: (ctx: TanStackQueryFunctionContext<TQueryKey>) => Promise<TData>;
  staleTime: number;
  gcTime: number;
  initialData?: () => TData | undefined;
  initialDataUpdatedAt?: () => number | undefined;
}

export interface TanStackSyncOptions<
  TQueries extends TanStackQueryMap,
  TScreens extends string,
  TContext,
  TTriggers extends TriggerMap<QueriesAsResourceMap<TQueries>, TContext> = TriggerMap<
    QueriesAsResourceMap<TQueries>,
    TContext
  >,
> {
  /** Namespace for persisted MMKV/KV storage (e.g. `'kanpla.pos.sync'`). */
  id: string;
  /** Existing TanStack `QueryClient` instance. */
  queryClient: TanStackQueryClientLike;
  /** Typed TanStack query registry backed by MMKV + `HanzioSync`. */
  queries: TQueries;
  /** Optional custom synchronous KV store (defaults to MMKV on device, in-memory Map in tests). */
  store?: KVStore;
  /** Optional transport override (defaults to native `HanzioSync` on device, `fetch` in tests). */
  transport?: SyncTransport;
  /** 1-hop navigation prefetch graph & screen-scoped poll policies. */
  screens?: Record<TScreens, ScreenPolicy<QueriesAsResourceMap<TQueries>, TContext>>;
  /** Event-driven refresh triggers (`sync.emit(...)`). */
  triggers?: TTriggers;
  /** Maximum concurrent low-priority background prefetches (default `2`). */
  maxBackgroundConcurrency?: number;
  /** Defer scheduled polls if user interacted within this window (ms, default `800`). */
  activeTouchCooldownMs?: number;
  /** Deterministic seed per device (e.g. `tillId`) to spread fleet poll schedules evenly. */
  jitterSeed?: (ctx: TContext) => string;
  /** Clock function (injectable for deterministic unit tests). */
  now?: () => number;
  /** Optional error hook for logging/observability. */
  onError?: (error: Error, info: { resource: keyof TQueries & string; key: string }) => void;
}

type TriggerPayload<THandler> = THandler extends (ctx: any, ref: any) => any
  ? []
  : THandler extends (ctx: any, ref: any, payload: infer P) => any
    ? undefined extends P
      ? [payload?: P]
      : [payload: P]
    : [];

export interface TanStackSync<
  TQueries extends TanStackQueryMap,
  TScreens extends string,
  TContext,
  TTriggers extends TriggerMap<QueriesAsResourceMap<TQueries>, TContext>,
> {
  /** Underlying `SyncEngine` instance. */
  readonly engine: SyncEngine<QueriesAsResourceMap<TQueries>, TScreens, TContext, TTriggers>;

  /**
   * Returns ready-to-spread TanStack Query options (`useQuery(sync.queryOptions('catalog', { date }))`).
   * Hydrates synchronously from MMKV on frame 1 and uses native `HanzioSync` byte-hash skip inside `queryFn`.
   */
  queryOptions<TName extends keyof TQueries>(
    name: TName,
    ...args: ParamsArgs<QueryParams<TQueries[TName]>>
  ): SyncedTanStackQueryOptions<QueryData<TQueries[TName]>, QueryKeyOf<TQueries[TName]>>;

  /** Synchronously reads merged data + sync metadata for a query. */
  get<TName extends keyof TQueries>(
    name: TName,
    ...args: ParamsArgs<QueryParams<TQueries[TName]>>
  ): ResourceState<QueryData<TQueries[TName]>>;

  /** Refreshes a query through `HanzioSync` and mirrors changed data into `QueryClient`. */
  refresh<TName extends keyof TQueries>(
    name: TName,
    params: QueryParams<TQueries[TName]>,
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
   * Applies an instant (<1 ms) optimistic overlay into both MMKV/engine and `QueryClient`,
   * protecting `QueryClient` against stale in-flight background polls flickering backwards.
   */
  applyOverlay<TName extends keyof TQueries>(
    name: TName,
    params: QueryParams<TQueries[TName]>,
    overlayId: string,
    updater: (
      prev: QueryData<TQueries[TName]> | undefined,
    ) => QueryData<TQueries[TName]>,
  ): ReleaseOverlay;

  /** Marks user interaction (defers imminent polls mid-touch; resumes idle-paused polls). */
  markUserActivity(): void;

  /** Pre-warms TCP/TLS/HTTP2 for an origin when using the native transport. */
  warmOrigin(origin: string): void;

  /** Prunes stale `'daily'` records from both MMKV and `QueryClient`. */
  pruneDaily(currentDateKey?: string): number;

  /** Clears `'session'` (and optionally `'daily'`) entries from both MMKV and `QueryClient`. */
  clearSession(options?: { includeDaily?: boolean }): void;

  /** Returns global sync diagnostics. */
  getStatus(): SyncStatus;

  /** Subscribes to global sync status changes. */
  subscribeStatus(listener: () => void): () => void;

  /** Hooks into native app foreground/background transitions. */
  attachAppState(
    subscribeAppState: (listener: (state: 'active' | 'background') => void) => () => void,
  ): () => void;

  /** Hooks into native network reachability. */
  attachNetworkPath(
    subscribeNetworkPath: (listener: (path: { status: string }) => void) => () => void,
  ): () => void;

  /** Cancels all timers, listeners, and in-flight requests. */
  destroy(): void;
}

export function defineTanStackQuery<
  TData,
  TParams = void,
  TQueryKey extends TanStackQueryKey = TanStackQueryKey,
>(
  definition: TanStackHttpQueryDefinition<TData, TParams, TQueryKey>,
): TanStackHttpQueryDefinition<TData, TParams, TQueryKey>;
export function defineTanStackQuery<
  TData,
  TParams = void,
  TQueryKey extends TanStackQueryKey = TanStackQueryKey,
>(
  definition: TanStackCustomQueryDefinition<TData, TParams, TQueryKey>,
): TanStackCustomQueryDefinition<TData, TParams, TQueryKey>;
export function defineTanStackQuery<
  TData,
  TParams = void,
  TQueryKey extends TanStackQueryKey = TanStackQueryKey,
>(
  definition: TanStackQueryDefinition<TData, TParams, TQueryKey>,
): TanStackQueryDefinition<TData, TParams, TQueryKey> {
  return definition;
}

const QUERY_KEY_PREFIX = 'qk:';

function readPersistedQueryKey(store: KVStore, resourceKey: string): TanStackQueryKey | undefined {
  const raw = store.getString(`${QUERY_KEY_PREFIX}${resourceKey}`);
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TanStackQueryKey) : undefined;
  } catch {
    return undefined;
  }
}

function writePersistedQueryKey(
  store: KVStore,
  resourceKey: string,
  queryKey: TanStackQueryKey,
): void {
  try {
    store.set(`${QUERY_KEY_PREFIX}${resourceKey}`, JSON.stringify(queryKey));
  } catch {
    /* ignore disk write failure */
  }
}

function removePersistedQueryKey(store: KVStore, resourceKey: string): void {
  try {
    store.remove(`${QUERY_KEY_PREFIX}${resourceKey}`);
  } catch {
    /* ignore removal failure */
  }
}

/**
 * Synchronously hydrates all persisted MMKV records into a TanStack `QueryClient`
 * before the first frame renders.
 */
export function hydrateTanStackQueryClient(
  queryClient: TanStackQueryClientLike,
  store: KVStore,
): number {
  let hydrated = 0;
  for (const resourceKey of listPersistedResourceKeys(store)) {
    const record = readPersistedRecord(store, resourceKey);
    const queryKey = readPersistedQueryKey(store, resourceKey);
    if (record && queryKey) {
      queryClient.setQueryData(queryKey, record.data, { updatedAt: record.updatedAt });
      hydrated += 1;
    }
  }
  return hydrated;
}

/**
 * Wires `@hanskristoffer/nitro-sync` directly underneath a TanStack `QueryClient`:
 * - Synchronous MMKV hydration before frame 1 (zero cold-boot spinners)
 * - Native off-thread `HanzioSync` ETag + SHA-256 skip inside `queryFn` (0 ms `JSON.parse` & 0 re-renders on unchanged polls)
 * - Typed 1-hop `screens` prefetch graph, event `triggers`, idle-aware polling, and anti-flicker `applyOverlay`
 */
export function createTanStackSync<
  TQueries extends TanStackQueryMap,
  TScreens extends string = string,
  TContext = void,
  TTriggers extends TriggerMap<QueriesAsResourceMap<TQueries>, TContext> = TriggerMap<
    QueriesAsResourceMap<TQueries>,
    TContext
  >,
>(
  options: TanStackSyncOptions<TQueries, TScreens, TContext, TTriggers>,
): TanStackSync<TQueries, TScreens, TContext, TTriggers> {
  const store = options.store ?? createSyncKVStore(options.id);
  const { queryClient } = options;
  const knownQueryKeys = new Map<string, TanStackQueryKey>();
  const mirroredSubscriptions = new Set<string>();
  const unsubs: Array<() => void> = [];

  const resourceKeyOf = <TName extends keyof TQueries>(
    name: TName,
    params: QueryParams<TQueries[TName]>,
  ): { resourceKey: string; queryKey: TanStackQueryKey } => {
    const def = options.queries[name]!;
    const queryKey = def.queryKey(params) as TanStackQueryKey;
    const resourceKey = def.key ? def.key(params) : JSON.stringify(queryKey);
    knownQueryKeys.set(resourceKey, queryKey);
    writePersistedQueryKey(store, resourceKey, queryKey);
    return { resourceKey, queryKey };
  };

  // Build matching ResourceMap for SyncEngine.
  const resources = {} as Record<string, unknown>;
  for (const [name, def] of Object.entries(options.queries)) {
    const computeKey = (params: unknown): string => {
      const qk = def.queryKey(params) as TanStackQueryKey;
      const rk = def.key ? def.key(params) : JSON.stringify(qk);
      knownQueryKeys.set(rk, qk);
      writePersistedQueryKey(store, rk, qk);
      return rk;
    };

    if (def.request) {
      resources[name] = defineResource({
        key: computeKey,
        minIntervalMs: def.minIntervalMs,
        partition: def.partition,
        dailyKey: def.dailyKey,
        request: def.request,
        parse: def.parse,
        onUpdated: def.onUpdated,
      });
    } else {
      resources[name] = defineResource({
        key: computeKey,
        minIntervalMs: def.minIntervalMs,
        partition: def.partition,
        dailyKey: def.dailyKey,
        fetch: def.fetch!,
        onUpdated: def.onUpdated,
      });
    }
  }

  // Synchronously hydrate persisted snapshots into QueryClient before frame 1!
  for (const resourceKey of listPersistedResourceKeys(store)) {
    const record = readPersistedRecord(store, resourceKey);
    const queryKey = readPersistedQueryKey(store, resourceKey);
    if (record && queryKey) {
      knownQueryKeys.set(resourceKey, queryKey);
      queryClient.setQueryData(queryKey, record.data, { updatedAt: record.updatedAt });
    }
  }

  const engine = createSyncEngine<
    QueriesAsResourceMap<TQueries>,
    TScreens,
    TContext,
    TTriggers
  >({
    id: options.id,
    store,
    transport: options.transport,
    resources: resources as QueriesAsResourceMap<TQueries>,
    screens: options.screens,
    triggers: options.triggers,
    maxBackgroundConcurrency: options.maxBackgroundConcurrency,
    activeTouchCooldownMs: options.activeTouchCooldownMs,
    jitterSeed: options.jitterSeed,
    now: options.now,
    onError: options.onError,
  });

  // Track mirrored data references (for subscribed keys) and hashes (for background-prefetched keys)
  // separately so unchanged background refreshes NEVER call queryClient.setQueryData (0 re-renders).
  const lastMirroredData = new Map<string, unknown>();
  const lastMirroredHash = new Map<string, string>();

  const ensureMirrored = <TName extends keyof TQueries>(
    name: TName,
    params: QueryParams<TQueries[TName]>,
  ): { resourceKey: string; queryKey: TanStackQueryKey } => {
    const { resourceKey, queryKey } = resourceKeyOf(name, params);
    if (!mirroredSubscriptions.has(resourceKey)) {
      mirroredSubscriptions.add(resourceKey);
      const initial = (
        engine.get as (r: TName, p: unknown) => ResourceState<QueryData<TQueries[TName]>>
      )(name, params);
      if (initial.data !== undefined) {
        lastMirroredData.set(resourceKey, initial.data);
      }
      const unsub = engine.subscribe(
        name,
        params as ResourceParams<QueriesAsResourceMap<TQueries>[TName]>,
        () => {
        const next = (
          engine.get as (r: TName, p: unknown) => ResourceState<QueryData<TQueries[TName]>>
        )(name, params);
        const prevRef = lastMirroredData.get(resourceKey);
        if (next.data !== prevRef) {
          lastMirroredData.set(resourceKey, next.data);
          if (next.data === undefined) {
            queryClient.removeQueries?.({ queryKey, exact: true });
          } else {
            queryClient.setQueryData(queryKey, next.data, {
              updatedAt: next.meta.updatedAt ?? undefined,
            });
          }
        }
      });
      unsubs.push(unsub);
    }
    return { resourceKey, queryKey };
  };

  // Also ensure any screen/trigger-initiated refresh mirrors into QueryClient automatically.
  const mirrorAllKnownKeys = (): void => {
    for (const [resourceKey, queryKey] of knownQueryKeys) {
      const record = readPersistedRecord(store, resourceKey);
      if (!record) continue;
      if (!mirroredSubscriptions.has(resourceKey)) {
        const prev = lastMirroredData.get(resourceKey);
        if (prev === undefined && queryClient.getQueryData(queryKey) === undefined) {
          lastMirroredData.set(resourceKey, record.data);
          queryClient.setQueryData(queryKey, record.data, { updatedAt: record.updatedAt });
        }
      }
    }
  };

  // Helper: sync every resource in `queries` when invoked via setScreen/emit/refresh by mirroring
  // via engine.subscribe on first access, PLUS wrapping `engine.refresh` for explicit calls.
  const wrapRefresh = async <TName extends keyof TQueries>(
    name: TName,
    params: QueryParams<TQueries[TName]>,
    opts?: RefreshOptions,
  ): Promise<void> => {
    ensureMirrored(name, params);
    await engine.refresh(
      name,
      params as ResourceParams<QueriesAsResourceMap<TQueries>[TName]>,
      opts,
    );
  };

  const queryOptions = <TName extends keyof TQueries>(
    name: TName,
    ...args: ParamsArgs<QueryParams<TQueries[TName]>>
  ): SyncedTanStackQueryOptions<QueryData<TQueries[TName]>, QueryKeyOf<TQueries[TName]>> => {
    const params = args[0] as QueryParams<TQueries[TName]>;
    const def = options.queries[name]!;
    const { queryKey } = ensureMirrored(name, params);

    return {
      queryKey: queryKey as QueryKeyOf<TQueries[TName]>,
      staleTime: def.minIntervalMs,
      gcTime: Number.POSITIVE_INFINITY,
      initialData: () =>
        (
          engine.get as (r: TName, p: unknown) => ResourceState<QueryData<TQueries[TName]>>
        )(name, params).data,
      initialDataUpdatedAt: () =>
        (
          engine.get as (r: TName, p: unknown) => ResourceState<QueryData<TQueries[TName]>>
        )(name, params).meta.updatedAt ?? undefined,
      queryFn: async (ctx) => {
        if (ctx.signal.aborted) {
          throw new Error('Query cancelled');
        }
        const force = ctx.meta?.force === true;
        await engine.refresh(
          name,
          params as ResourceParams<QueriesAsResourceMap<TQueries>[TName]>,
          { force, priority: 'high' },
        );
        const state = (
          engine.get as (r: TName, p: unknown) => ResourceState<QueryData<TQueries[TName]>>
        )(name, params);
        if (state.meta.error) {
          throw state.meta.error;
        }
        if (state.data !== undefined) {
          lastMirroredData.set(
            def.key ? def.key(params) : JSON.stringify(queryKey),
            state.data,
          );
        }
        return state.data as QueryData<TQueries[TName]>;
      },
    };
  };

  // Mirror screen-prefetched keys that haven't had queryOptions() called yet into QueryClient.
  const unsubStatus = engine.subscribeStatus(() => {
    for (const [resourceKey, queryKey] of knownQueryKeys) {
      if (mirroredSubscriptions.has(resourceKey)) continue;
      const record = readPersistedRecord(store, resourceKey);
      if (!record) continue;
      const prevHash = lastMirroredHash.get(resourceKey);
      const existing = queryClient.getQueryData(queryKey);
      if (prevHash !== undefined && prevHash === record.hash && existing !== undefined) {
        // Byte-identical background refresh: do not touch QueryClient (0 re-renders).
        continue;
      }
      lastMirroredHash.set(resourceKey, record.hash);
      lastMirroredData.set(resourceKey, record.data);
      queryClient.setQueryData(queryKey, record.data, { updatedAt: record.updatedAt });
    }
  });
  unsubs.push(unsubStatus);

  const pruneDaily = (currentDateKey?: string): number => {
    const before = new Set(listPersistedResourceKeys(store));
    const pruned = engine.pruneDaily(currentDateKey);
    const after = new Set(listPersistedResourceKeys(store));
    for (const key of before) {
      if (!after.has(key)) {
        const qk = knownQueryKeys.get(key) ?? readPersistedQueryKey(store, key);
        if (qk) {
          queryClient.removeQueries?.({ queryKey: qk, exact: true });
        }
        removePersistedQueryKey(store, key);
        knownQueryKeys.delete(key);
        lastMirroredData.delete(key);
        lastMirroredHash.delete(key);
      }
    }
    return pruned;
  };

  const clearSession = (clearOpts?: { includeDaily?: boolean }): void => {
    const before = new Set(listPersistedResourceKeys(store));
    engine.clearSession(clearOpts);
    const after = new Set(listPersistedResourceKeys(store));
    for (const key of before) {
      if (!after.has(key)) {
        const qk = knownQueryKeys.get(key) ?? readPersistedQueryKey(store, key);
        if (qk) {
          queryClient.removeQueries?.({ queryKey: qk, exact: true });
        }
        removePersistedQueryKey(store, key);
        knownQueryKeys.delete(key);
        lastMirroredData.delete(key);
        lastMirroredHash.delete(key);
      }
    }
  };

  mirrorAllKnownKeys();

  return {
    engine,
    queryOptions,
    get: (name, ...args) => {
      ensureMirrored(name, args[0] as QueryParams<TQueries[typeof name]>);
      return (
        engine.get as (r: typeof name, p: unknown) => ResourceState<QueryData<TQueries[typeof name]>>
      )(name, args[0]);
    },
    refresh: wrapRefresh,
    setScreen: (screen, ctx) => {
      engine.setScreen(screen, ctx);
    },
    setContext: (ctx) => {
      engine.setContext(ctx);
    },
    emit: (trigger, ...args) =>
      (engine.emit as (t: typeof trigger, ...a: unknown[]) => Promise<void>)(trigger, ...args),
    applyOverlay: (name, params, overlayId, updater) => {
      ensureMirrored(name, params);
      return engine.applyOverlay(
        name,
        params as ResourceParams<QueriesAsResourceMap<TQueries>[typeof name]>,
        overlayId,
        updater as (
          prev: ResourceData<QueriesAsResourceMap<TQueries>[typeof name]> | undefined,
        ) => ResourceData<QueriesAsResourceMap<TQueries>[typeof name]>,
      );
    },
    markUserActivity: () => engine.markUserActivity(),
    warmOrigin: (origin) => engine.warmOrigin(origin),
    pruneDaily,
    clearSession,
    getStatus: () => engine.getStatus(),
    subscribeStatus: (listener) => engine.subscribeStatus(listener),
    attachAppState: (sub) => engine.attachAppState(sub),
    attachNetworkPath: (sub) => engine.attachNetworkPath(sub),
    destroy: () => {
      for (const unsub of unsubs) unsub();
      unsubs.length = 0;
      engine.destroy();
    },
  };
}
