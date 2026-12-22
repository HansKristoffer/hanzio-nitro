import { createKVStore, type KVStore } from '../kv';

export interface QueryPersister<TClient = unknown> {
  /** Stores the client within `throttleMs`. Only the latest one is written. */
  persistClient(client: TClient): void;
  restoreClient(): TClient | undefined;
  removeClient(): void;
  /** Writes a waiting client now, for example when the app goes to the background. */
  flush(): void;
}

export interface KVPersisterOptions {
  /** Key under which the serialized query client is stored. */
  key: string;
  /** Backing synchronous KV store. */
  store: KVStore;
  /** Optional `JSON.parse` reviver (for example, turning ISO date strings back into `Date` objects). */
  reviver?: (key: string, value: unknown) => unknown;
  /** Shortest time between two writes in ms (default 1000, `0` writes at once). */
  throttleMs?: number;
}

/**
 * Synchronous TanStack Query persister backed by any `KVStore` (`nitro-mmkv` on
 * device, in-memory map in tests). TanStack persists the whole cache on every
 * query event, so writes are throttled.
 */
export function createKVPersister<TClient = unknown>(
  options: KVPersisterOptions,
): QueryPersister<TClient> {
  const throttleMs = options.throttleMs ?? 1000;
  let latest: TClient | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const cancelWrite = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    latest = undefined;
  };

  const flush = (): void => {
    if (timer === undefined) return;
    const client = latest;
    cancelWrite();
    try {
      options.store.set(options.key, JSON.stringify(client));
    } catch {
      /* keep the in-memory query cache if disk write fails */
    }
  };

  return {
    flush,
    persistClient(client: TClient): void {
      latest = client;
      timer ??= setTimeout(flush, throttleMs);
      if (throttleMs <= 0) flush();
    },
    restoreClient(): TClient | undefined {
      flush();
      try {
        const raw = options.store.getString(options.key);
        if (!raw) return undefined;
        return JSON.parse(raw, options.reviver) as TClient;
      } catch {
        return undefined;
      }
    },
    removeClient(): void {
      // A write that is still waiting would bring the removed cache back.
      cancelWrite();
      try {
        options.store.remove(options.key);
      } catch {
        /* ignore removal failure */
      }
    },
  };
}

export interface MMKVPersisterOptions {
  /** MMKV instance id and cache key (e.g. `'myapp.query-cache'`). */
  id: string;
  /** Optional storage key inside the MMKV store (defaults to `id`). */
  key?: string;
  /** Optional `JSON.parse` reviver. */
  reviver?: (key: string, value: unknown) => unknown;
  /** Shortest time between two writes in ms (default 1000, `0` writes at once). */
  throttleMs?: number;
}

export function createMMKVPersister<TClient = unknown>(
  options: MMKVPersisterOptions,
): QueryPersister<TClient> {
  return createKVPersister<TClient>({
    key: options.key ?? options.id,
    store: createKVStore(options.id),
    reviver: options.reviver,
    throttleMs: options.throttleMs,
  });
}
