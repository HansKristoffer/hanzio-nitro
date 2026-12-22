import { createKVStore, type KVStore } from '../kv';

export interface OfflineQueueItem<TPayload> {
  id: string;
  payload: TPayload;
  createdAt: number;
  attempts: number;
  lastError?: string;
}

export interface OfflineQueueOptions<TPayload> {
  /** Storage namespace / key for persisted queue entries. */
  id: string;
  /** Backing synchronous KV store (defaults to `createKVStore(id)`). */
  store?: KVStore;
  /** Processes one queued item; throw to keep it queued for retry. */
  process: (item: OfflineQueueItem<TPayload>) => Promise<void>;
  /** Maximum attempts before dropping an item (default Infinity — never drop). */
  maxAttempts?: number;
  /** Optional custom ID generator. */
  createId?: () => string;
  /** Called when an item fails an attempt (still queued unless maxAttempts reached). */
  onError?: (error: unknown, item: OfflineQueueItem<TPayload>) => void;
  /** Called when an item exceeds `maxAttempts` and is dropped from the queue. */
  onDrop?: (error: unknown, item: OfflineQueueItem<TPayload>) => void;
}

export interface FlushResult {
  processed: number;
  dropped: number;
  remaining: number;
}

export interface OfflineQueue<TPayload> {
  enqueue(payload: TPayload): OfflineQueueItem<TPayload>;
  flush(): Promise<FlushResult>;
  list(): OfflineQueueItem<TPayload>[];
  size(): number;
  clear(): void;
  subscribe(listener: (items: OfflineQueueItem<TPayload>[]) => void): () => void;
  /** Automatically flushes whenever the app transitions to `'active'`. Returns unsubscribe. */
  attachAppState(subscribeAppState: (listener: (state: 'active' | 'background') => void) => () => void): () => void;
  /** Automatically flushes whenever native network reachability reports `status === 'online'`. Returns unsubscribe. */
  attachNetworkPath(
    subscribeNetworkPath: (listener: (path: { status: string }) => void) => () => void,
  ): () => void;
}

function defaultId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Durable FIFO write queue backed by synchronous `nitro-mmkv` (with in-memory
 * fallback in Bun tests). Survives app restarts and deduplicates concurrent flushes.
 */
export function createOfflineQueue<TPayload>(
  options: OfflineQueueOptions<TPayload>,
): OfflineQueue<TPayload> {
  const store = options.store ?? createKVStore(options.id);
  const storageKey = `${options.id}.items`;
  const maxAttempts = options.maxAttempts ?? Number.POSITIVE_INFINITY;
  const makeId = options.createId ?? defaultId;
  const listeners = new Set<(items: OfflineQueueItem<TPayload>[]) => void>();

  const readItems = (): OfflineQueueItem<TPayload>[] => {
    const raw = store.getString(storageKey);
    if (!raw) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as OfflineQueueItem<TPayload>[]) : [];
    } catch {
      return [];
    }
  };

  let items: OfflineQueueItem<TPayload>[] = readItems();
  let activeFlush: Promise<FlushResult> | null = null;

  const persistAndNotify = (): void => {
    try {
      if (items.length === 0) store.remove(storageKey);
      else store.set(storageKey, JSON.stringify(items));
    } catch {
      /* keep in-memory state if disk write fails */
    }
    const snapshot = items.slice();
    for (const listener of listeners) {
      try {
        listener(snapshot);
      } catch (error) {
        // The write is already stored, so a broken listener must not make it look failed.
        console.error('[nitro-kit] offline queue listener threw', error);
      }
    }
  };

  const enqueue = (payload: TPayload): OfflineQueueItem<TPayload> => {
    const item: OfflineQueueItem<TPayload> = {
      id: makeId(),
      payload,
      createdAt: Date.now(),
      attempts: 0,
    };
    items = [...items, item];
    persistAndNotify();
    return item;
  };

  const runFlush = async (): Promise<FlushResult> => {
    let processed = 0;
    let dropped = 0;

    while (items.length > 0) {
      const head = items[0]!;
      let sent = false;
      let error: unknown;
      try {
        await options.process(head);
        sent = true;
      } catch (err) {
        error = err;
      }

      // clear() can empty the queue while an item is being sent. Match on the item, not on its
      // position, so a cleared item stays gone and writes added since then are kept.
      const stillQueued = items.includes(head);
      if (sent) {
        processed += 1;
        if (stillQueued) {
          items = items.filter((item) => item !== head);
          persistAndNotify();
        }
        continue;
      }
      if (!stillQueued) continue;

      const updated: OfflineQueueItem<TPayload> = {
        ...head,
        attempts: head.attempts + 1,
        lastError: error instanceof Error ? error.message : String(error),
      };
      const drop = updated.attempts >= maxAttempts;
      items = drop
        ? items.filter((item) => item !== head)
        : items.map((item) => (item === head ? updated : item));
      persistAndNotify();

      options.onError?.(error, updated);
      if (!drop) break;
      dropped += 1;
      options.onDrop?.(error, updated);
    }

    return { processed, dropped, remaining: items.length };
  };

  const flush = (): Promise<FlushResult> => {
    if (activeFlush) return activeFlush;
    activeFlush = runFlush().finally(() => {
      activeFlush = null;
    });
    return activeFlush;
  };

  return {
    enqueue,
    flush,
    list: () => items.slice(),
    size: () => items.length,
    clear: () => {
      items = [];
      persistAndNotify();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    attachAppState: (subscribeAppState) =>
      subscribeAppState((state) => {
        if (state === 'active' && items.length > 0) {
          void flush();
        }
      }),
    attachNetworkPath: (subscribeNetworkPath) =>
      subscribeNetworkPath((path) => {
        if (path.status === 'online' && items.length > 0) {
          void flush();
        }
      }),
  };
}
