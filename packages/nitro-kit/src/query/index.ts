import { createKVStore, type KVStore } from '../kv';

export interface QueryPersister<TClient = unknown> {
  persistClient(client: TClient): void;
  restoreClient(): TClient | undefined;
  removeClient(): void;
}

export interface KVPersisterOptions {
  /** Key under which the serialized query client is stored. */
  key: string;
  /** Backing synchronous KV store. */
  store: KVStore;
  /** Optional `JSON.parse` reviver (for example, turning ISO date strings back into `Date` objects). */
  reviver?: (key: string, value: unknown) => unknown;
}

/**
 * Synchronous TanStack Query persister backed by any `KVStore` (`nitro-mmkv` on
 * device, in-memory map in tests).
 */
export function createKVPersister<TClient = unknown>(
  options: KVPersisterOptions,
): QueryPersister<TClient> {
  return {
    persistClient(client: TClient): void {
      try {
        options.store.set(options.key, JSON.stringify(client));
      } catch {
        /* keep the in-memory query cache if disk write fails */
      }
    },
    restoreClient(): TClient | undefined {
      try {
        const raw = options.store.getString(options.key);
        if (!raw) return undefined;
        return JSON.parse(raw, options.reviver) as TClient;
      } catch {
        return undefined;
      }
    },
    removeClient(): void {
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
}

export function createMMKVPersister<TClient = unknown>(
  options: MMKVPersisterOptions,
): QueryPersister<TClient> {
  return createKVPersister<TClient>({
    key: options.key ?? options.id,
    store: createKVStore(options.id),
    reviver: options.reviver,
  });
}
