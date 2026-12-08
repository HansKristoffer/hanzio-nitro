import { isNitroRuntimeAvailable } from './runtime';

export interface KVStore {
  getString(key: string): string | undefined;
  set(key: string, value: string): void;
  remove(key: string): void;
  getAllKeys(): string[];
}

const memoryStores = new Map<string, Map<string, string>>();

/**
 * Creates a synchronous key-value store backed by `nitro-mmkv` on device and an
 * isolated in-memory Map under Bun/Node unit tests.
 */
export function createKVStore(id: string): KVStore {
  if (isNitroRuntimeAvailable()) {
    try {
      const { MMKV } = require('nitro-mmkv') as typeof import('nitro-mmkv');
      const mmkv = new MMKV({ id });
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

export function clearMemoryKVStores(): void {
  memoryStores.clear();
}
