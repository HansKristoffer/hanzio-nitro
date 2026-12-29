import type { PersistedRecord } from './store';

export interface KVStore {
  getString(key: string): string | undefined;
  set(key: string, value: string): void;
  remove(key: string): void;
  getAllKeys(): string[];
}

export type ResourcePartition = 'session' | 'daily' | 'forever';

export type ParamsArgs<TParams> = [TParams] extends [void]
  ? [params?: void]
  : undefined extends TParams
    ? [params?: TParams]
    : [params: TParams];

export type SyncHttpMethod = 'GET' | 'POST';

export interface SyncRequestDescriptor {
  /** Absolute `http:` or `https:` URL. */
  url: string;
  /** HTTP method (defaults to `'GET'`). `'POST'` enables native off-thread SHA-256 skip for RPC/GraphQL/BFF queries. */
  method?: SyncHttpMethod | undefined;
  /** Optional UTF-8 request body for `'POST'` requests. */
  body?: string | undefined;
  /** Optional request headers (auth token, Accept, Content-Type, etc.). */
  headers?: Record<string, string> | undefined;
  /** Request timeout in milliseconds (default 15_000). */
  timeoutMs?: number | undefined;
}

export interface SyncAbortSignal {
  readonly aborted: boolean;
  addEventListener?(type: 'abort', listener: () => void, options?: { once?: boolean }): void;
  removeEventListener?(type: 'abort', listener: () => void): void;
}

export interface ResourceFetchContext {
  signal: SyncAbortSignal;
  knownHash?: string | undefined;
  knownEtag?: string | undefined;
}

export interface HttpResourceDefinition<TData, TParams = void> {
  /** Stable cache key for this resource + params (e.g. `'catalog:2026-12-15:anon'`). */
  key: (params: TParams) => string;
  /** Minimum ms between automatic refreshes unless `force: true` is passed. */
  minIntervalMs: number;
  /** Lifetime partition: `'daily'` (pruned on date rollover), `'session'` (cleared on sign-out), or `'forever'`. */
  partition?: ResourcePartition | undefined;
  /** Optional date tag extractor for `'daily'` pruning (defaults to `new Date().toISOString().slice(0, 10)`). */
  dailyKey?: ((params: TParams) => string) | undefined;
  /** HTTP request descriptor (sync or async, e.g. to resolve a fresh Bearer token) — executes off-thread in native `HanzioSync` with ETag + SHA-256 skip. */
  request: (params: TParams) => SyncRequestDescriptor | Promise<SyncRequestDescriptor>;
  /** Parses UTF-8 body into `TData` (defaults to `JSON.parse`). Never called when bytes are unchanged. */
  parse?: ((rawBody: string, params: TParams) => TData) | undefined;
  /** Runs after fresh data is committed (e.g. warming product images into disk cache). */
  onUpdated?: ((data: TData, params: TParams) => void) | undefined;
  fetch?: undefined;
}

export interface CustomResourceDefinition<TData, TParams = void> {
  key: (params: TParams) => string;
  minIntervalMs: number;
  partition?: ResourcePartition | undefined;
  dailyKey?: ((params: TParams) => string) | undefined;
  /** Custom async fetcher for non-HTTP or composite calls. Still gets MMKV persistence, cooldowns & diff skip. */
  fetch: (params: TParams, ctx: ResourceFetchContext) => Promise<TData>;
  onUpdated?: ((data: TData, params: TParams) => void) | undefined;
  request?: undefined;
  parse?: undefined;
}

export type ResourceDefinition<TData = unknown, TParams = any> =
  | HttpResourceDefinition<TData, TParams>
  | CustomResourceDefinition<TData, TParams>;

export type ResourceMap = Record<string, ResourceDefinition<any, any>>;

export type ResourceData<TDef> =
  TDef extends ResourceDefinition<infer TData, any> ? TData : never;

export type ResourceParams<TDef> =
  TDef extends ResourceDefinition<any, infer TParams> ? TParams : never;

export interface ResourceRefOptions {
  /** Bypass `minIntervalMs` cooldown and fetch immediately. */
  force?: boolean | undefined;
}

export interface ResourceRef<
  TResources extends ResourceMap,
  TName extends keyof TResources = keyof TResources,
> {
  resource: TName;
  params: ResourceParams<TResources[TName]>;
  force?: boolean | undefined;
}

export type AnyResourceRef<TResources extends ResourceMap> = {
  [K in keyof TResources]: ResourceRef<TResources, K>;
}[keyof TResources];

export type RefBuilder<TResources extends ResourceMap> = <
  TName extends keyof TResources,
>(
  resource: TName,
  ...args: [ResourceParams<TResources[TName]>] extends [void]
    ? [params?: void, options?: ResourceRefOptions]
    : undefined extends ResourceParams<TResources[TName]>
      ? [params?: ResourceParams<TResources[TName]>, options?: ResourceRefOptions]
      : [params: ResourceParams<TResources[TName]>, options?: ResourceRefOptions]
) => ResourceRef<TResources, TName>;

export interface ScreenPollPolicy<TResources extends ResourceMap, TContext> {
  targets: (ctx: TContext, ref: RefBuilder<TResources>) => AnyResourceRef<TResources>[];
  /** Base interval between polls in milliseconds. */
  everyMs: number;
  /** Fractional deterministic jitter in `[0, 0.5]` (default `0.15`). */
  jitterRatio?: number;
  /** Pause polling after this many ms with no `markUserActivity()` call (resumes automatically on activity). */
  pauseAfterIdleMs?: number;
}

export interface ScreenPolicy<TResources extends ResourceMap, TContext> {
  /** Resources rendered on this screen (high priority on enter, subject to `minIntervalMs`). */
  needs?: (ctx: TContext, ref: RefBuilder<TResources>) => AnyResourceRef<TResources>[];
  /** 1-hop lookahead resources reachable from this screen (low priority, capped concurrency, cancelled on exit). */
  next?: (ctx: TContext, ref: RefBuilder<TResources>) => AnyResourceRef<TResources>[];
  /** Optional screen-scoped poll loop; automatically stops when leaving this screen. */
  poll?: ScreenPollPolicy<TResources, TContext>;
  /** Pause all background reads & polls while this screen is active (e.g. payment/checkout). */
  pauseAllReads?: boolean;
}

export type TriggerHandler<TResources extends ResourceMap, TContext, TPayload = void> =
  [TPayload] extends [void]
    ? (ctx: TContext, ref: RefBuilder<TResources>) => AnyResourceRef<TResources>[]
    : (ctx: TContext, ref: RefBuilder<TResources>, payload: TPayload) => AnyResourceRef<TResources>[];

export type TriggerMap<TResources extends ResourceMap, TContext> = Record<
  string,
  (ctx: TContext, ref: RefBuilder<TResources>, payload?: any) => AnyResourceRef<TResources>[]
>;

export interface SyncFetchRequest {
  requestId: string;
  group: string;
  url: string;
  method: string;
  body: string;
  headersJson: string;
  timeoutMs: number;
  knownHash: string;
  knownEtag: string;
}

export interface SyncFetchResult {
  status: number;
  unchanged: boolean;
  cancelled: boolean;
  hash: string;
  etag: string;
  body: string;
  durationMs: number;
}

export interface HanzioSyncNative {
  fetchIfChanged(request: SyncFetchRequest): Promise<SyncFetchResult>;
  cancel(requestId: string): void;
  cancelGroup(group: string): void;
  warmOrigin(origin: string): void;
}

export interface SyncTransportRequest {
  requestId: string;
  group: string;
  url: string;
  method?: SyncHttpMethod | undefined;
  body?: string | undefined;
  headers?: Record<string, string> | undefined;
  timeoutMs?: number | undefined;
  knownHash?: string | undefined;
  knownEtag?: string | undefined;
}

export interface SyncTransportResult {
  status: number;
  unchanged: boolean;
  cancelled: boolean;
  hash: string;
  etag: string;
  body: string;
  durationMs: number;
}

export interface SyncTransport {
  fetchIfChanged(request: SyncTransportRequest): Promise<SyncTransportResult>;
  cancel(requestId: string): void;
  cancelGroup(group: string): void;
  warmOrigin?(origin: string): void;
}

export interface ResourceMeta {
  /** Epoch ms when data was last fetched or confirmed unchanged, or `null` if never synced. */
  updatedAt: number | null;
  /** True while a foreground/visible refresh for this key is currently in flight. */
  isSyncing: boolean;
  /** Content hash of the stored snapshot, if any. */
  hash: string;
  /** Last seen HTTP ETag, if any. */
  etag: string;
  /** Last refresh error, cleared on next successful fetch/304/unchanged. */
  error: Error | null;
  /** Number of active optimistic overlays layered on top of this resource. */
  overlayCount: number;
  /** Monotonic revision incremented only when visible data or meta actually changes. */
  revision: number;
}

export interface ResourceState<TData> {
  data: TData | undefined;
  meta: ResourceMeta;
}

export interface ReleaseOverlayOptions {
  /**
   * Keep the overlay visible until a refresh for this key started *after*
   * `release()` finishes — preventing stale in-flight polls from flickering
   * the UI backwards.
   */
  waitForNextSync?: boolean;
}

export type ReleaseOverlay = (options?: ReleaseOverlayOptions) => void;

export interface RefreshOptions {
  force?: boolean | undefined;
  priority?: 'high' | 'low' | undefined;
  group?: string | undefined;
  /** Optional caller abort signal (cancels this fetch and rejects with `SyncCancelledError`). */
  signal?: SyncAbortSignal | undefined;
  /** If true, rejects with `SyncCancelledError` when aborted/cancelled by `cancelGroup` or `signal`. */
  throwOnCancel?: boolean | undefined;
}

export interface SyncCommitEvent {
  key: string;
  data: unknown;
  updatedAt: number | null;
  hash: string;
  persisted: boolean;
}

export interface SyncStatus {
  screen: string | null;
  activeRequests: number;
  queuedRequests: number;
  isOnline: boolean;
  isForeground: boolean;
  isPausedForIdle: boolean;
  lastError: { resource: string; key: string; error: Error; at: number } | null;
}

export interface SyncEngineOptions<
  TResources extends ResourceMap,
  TScreens extends string,
  TContext,
  TTriggers extends TriggerMap<TResources, TContext> = TriggerMap<TResources, TContext>,
> {
  /** Namespace for persisted KV storage (e.g. `'kanpla.pos.sync'`). */
  id: string;
  /** Typed resource registry. */
  resources: TResources;
  /** Optional custom synchronous KV store (defaults to MMKV on device, in-memory Map in tests). */
  store?: KVStore | undefined;
  /** Records already read from `store`, by resource key, so the engine doesn't parse them again. */
  initialRecords?: ReadonlyMap<string, PersistedRecord> | undefined;
  /** Optional transport override (defaults to native `HanzioSync` on device, `fetch` fallback in tests). */
  transport?: SyncTransport | undefined;
  /** 1-hop navigation graph & per-screen poll policies. */
  screens?: Record<TScreens, ScreenPolicy<TResources, TContext>> | undefined;
  /** Event-driven refresh triggers (`sync.emit(...)`). */
  triggers?: TTriggers | undefined;
  /** Maximum concurrent low-priority background prefetches (default `2`). */
  maxBackgroundConcurrency?: number | undefined;
  /** Defer scheduled polls if user interacted within this window (ms, default `800`). */
  activeTouchCooldownMs?: number | undefined;
  /** Deterministic seed per device (e.g. `tillId`) to spread fleet poll schedules evenly. */
  jitterSeed?: ((ctx: TContext) => string) | undefined;
  /** Clock function (injectable for deterministic unit tests; defaults to `Date.now`). */
  now?: (() => number) | undefined;
  /** Optional error hook for logging/observability. */
  onError?: ((error: Error, info: { resource: keyof TResources & string; key: string }) => void) | undefined;
  /** Optional low-level commit hook (called ONLY when visible merged data changes, never on unchanged polls). */
  onCommit?: ((event: SyncCommitEvent) => void) | undefined;
}
