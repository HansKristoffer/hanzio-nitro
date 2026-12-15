import type { KVStore, ResourcePartition } from './types';

export interface PersistedRecord<TData = unknown> {
  v: 1;
  updatedAt: number;
  hash: string;
  etag: string;
  partition: ResourcePartition;
  dailyKey?: string;
  data: TData;
}

const memoryStores = new Map<string, Map<string, string>>();

/** True when running inside the Nitro native runtime (iOS/Android), false in Bun/Node tests. */
export function isNitroRuntimeAvailable(): boolean {
  return typeof globalThis !== 'undefined' && 'NitroModulesProxy' in globalThis;
}

/**
 * Creates a synchronous KV store backed by `nitro-mmkv` on device (when installed)
 * and an isolated in-memory Map in Bun/Node unit tests.
 */
declare const require: ((id: string) => unknown) | undefined;

export function createSyncKVStore(id: string): KVStore {
  if (isNitroRuntimeAvailable() && typeof require === 'function') {
    try {
      const mod = require('nitro-mmkv') as {
        MMKV: new (opts: { id: string }) => KVStore;
      };
      const mmkv = new mod.MMKV({ id });
      return {
        getString: (key) => mmkv.getString(key),
        set: (key, value) => mmkv.set(key, value),
        remove: (key) => {
          mmkv.remove(key);
        },
        getAllKeys: () => mmkv.getAllKeys(),
      };
    } catch {
      /* fall back to in-memory store when nitro-mmkv is unavailable */
    }
  }

  let map = memoryStores.get(id);
  if (!map) {
    map = new Map<string, string>();
    memoryStores.set(id, map);
  }
  const backing = map;
  return {
    getString: (key) => backing.get(key),
    set: (key, value) => {
      backing.set(key, value);
    },
    remove: (key) => {
      backing.delete(key);
    },
    getAllKeys: () => Array.from(backing.keys()),
  };
}

export function clearMemorySyncStores(): void {
  memoryStores.clear();
}

const RECORD_PREFIX = 'r:';

export function storageKeyFor(resourceKey: string): string {
  return `${RECORD_PREFIX}${resourceKey}`;
}

export function readPersistedRecord<TData>(
  store: KVStore,
  resourceKey: string,
): PersistedRecord<TData> | undefined {
  const raw = store.getString(storageKeyFor(resourceKey));
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedRecord<TData>>;
    if (parsed && parsed.v === 1 && typeof parsed.updatedAt === 'number') {
      return parsed as PersistedRecord<TData>;
    }
  } catch {
    /* corrupted entry; caller treats as cache miss */
  }
  return undefined;
}

export function writePersistedRecord<TData>(
  store: KVStore,
  resourceKey: string,
  record: PersistedRecord<TData>,
): void {
  try {
    store.set(storageKeyFor(resourceKey), JSON.stringify(record));
  } catch {
    /* keep in-memory state if disk write fails */
  }
}

export function removePersistedRecord(store: KVStore, resourceKey: string): void {
  try {
    store.remove(storageKeyFor(resourceKey));
  } catch {
    /* ignore removal errors */
  }
}

export function listPersistedResourceKeys(store: KVStore): string[] {
  const keys: string[] = [];
  for (const key of store.getAllKeys()) {
    if (key.startsWith(RECORD_PREFIX)) {
      keys.push(key.slice(RECORD_PREFIX.length));
    }
  }
  return keys;
}

/** Deterministic 32-bit FNV-1a hash used for per-device poll jitter. */
export function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Computes a deterministic signed offset in `[-1, +1]` from a device seed + salt
 * so a large fleet of devices does not synchronize poll ticks on the same second.
 */
export function deterministicJitterFactor(seed: string, salt = ''): number {
  const h = fnv1a32(`${seed}:${salt}`);
  return (h / 0xffffffff) * 2 - 1;
}
