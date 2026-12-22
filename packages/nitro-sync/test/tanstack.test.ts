import { beforeEach, describe, expect, spyOn, test } from 'bun:test';
import {
  clearMemorySyncStores,
  createSyncKVStore,
  SyncCancelledError,
  SyncHttpError,
  type KVStore,
  type SyncTransport,
  type SyncTransportResult,
} from '../src/index';
import {
  createTanStackSync,
  defineTanStackQuery,
  type TanStackQueryClientLike,
  type TanStackQueryKey,
} from '../src/tanstack';

function createDeferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createMockQueryClient() {
  const cache = new Map<string, { data: unknown; updatedAt?: number; isInvalidated?: boolean }>();
  const setCalls: Array<{ key: string; data: unknown; updatedAt?: number }> = [];
  const cancelCalls: string[] = [];
  const removeCalls: string[] = [];

  const client: TanStackQueryClientLike = {
    getQueryData(queryKey: TanStackQueryKey): unknown {
      return cache.get(JSON.stringify(queryKey))?.data;
    },
    setQueryData(
      queryKey: TanStackQueryKey,
      updater: unknown,
      options?: { updatedAt?: number },
    ): unknown {
      const k = JSON.stringify(queryKey);
      const prev = cache.get(k)?.data;
      const next =
        typeof updater === 'function' ? (updater as (p: unknown) => unknown)(prev) : updater;
      cache.set(k, { data: next, updatedAt: options?.updatedAt, isInvalidated: false });
      setCalls.push({ key: k, data: next, updatedAt: options?.updatedAt });
      return next;
    },
    getQueryState(queryKey: TanStackQueryKey) {
      const item = cache.get(JSON.stringify(queryKey));
      if (!item) return undefined;
      return {
        dataUpdatedAt: item.updatedAt,
        isInvalidated: item.isInvalidated,
      };
    },
    async cancelQueries(filters) {
      if (filters?.queryKey) cancelCalls.push(JSON.stringify(filters.queryKey));
    },
    removeQueries(filters) {
      if (!filters?.queryKey) {
        cache.clear();
        return;
      }
      const k = JSON.stringify(filters.queryKey);
      cache.delete(k);
      removeCalls.push(k);
    },
  };

  const invalidate = (queryKey: TanStackQueryKey): void => {
    const k = JSON.stringify(queryKey);
    const cur = cache.get(k);
    if (cur) cur.isInvalidated = true;
  };

  return { client, cache, setCalls, cancelCalls, removeCalls, invalidate };
}

beforeEach(() => {
  clearMemorySyncStores();
});

describe('@hanskristoffer/nitro-sync/tanstack', () => {
  test('hydrates QueryClient synchronously from MMKV on cold boot with 0 render disk writes', async () => {
    const baseStore = createSyncKVStore('test.ts.hydrate');
    let diskWrites = 0;
    const countedStore: KVStore = {
      getString: (k) => baseStore.getString(k),
      set: (k, v) => {
        diskWrites += 1;
        baseStore.set(k, v);
      },
      remove: (k) => baseStore.remove(k),
      getAllKeys: () => baseStore.getAllKeys(),
    };

    let fetches = 0;
    const transport: SyncTransport = {
      async fetchIfChanged(): Promise<SyncTransportResult> {
        fetches += 1;
        return {
          status: 200,
          unchanged: false,
          cancelled: false,
          hash: 'h-cat-1',
          etag: '"cat-1"',
          body: JSON.stringify({ items: ['Pie', 'Coffee'] }),
          durationMs: 8,
        };
      },
      cancel() {},
      cancelGroup() {},
    };

    const queries = {
      catalog: defineTanStackQuery<{ items: string[] }, { date: string }>({
        queryKey: (p) => ['catalog', p.date] as const,
        minIntervalMs: 120_000,
        partition: 'daily',
        dailyKey: (p) => p.date,
        request: (p) => ({ url: `https://api.example.com/v1/catalog?date=${p.date}` }),
      }),
    };

    const qc1 = createMockQueryClient();
    const sync1 = createTanStackSync({
      id: 'test.ts.hydrate',
      queryClient: qc1.client,
      store: countedStore,
      transport,
      queries,
    });

    // Calling queryOptions during render must NOT write to MMKV.
    const writesBeforeRender = diskWrites;
    const opts1 = sync1.queryOptions('catalog', { date: '2026-12-15' });
    expect(diskWrites).toBe(writesBeforeRender);

    // queryFn fetches and commits once (no double setQueryData while queryFn is running).
    const data1 = await opts1.queryFn({
      queryKey: opts1.queryKey,
      signal: { aborted: false },
    });
    expect(data1).toEqual({ items: ['Pie', 'Coffee'] });
    expect(qc1.setCalls).toHaveLength(0); // TanStack itself commits the returned value once!
    expect(fetches).toBe(1);
    sync1.destroy();

    // Cold restart with a brand-new QueryClient: already hydrated synchronously on frame 1!
    const qc2 = createMockQueryClient();
    const sync2 = createTanStackSync({
      id: 'test.ts.hydrate',
      queryClient: qc2.client,
      store: countedStore,
      transport,
      queries,
    });
    expect(qc2.client.getQueryData(['catalog', '2026-12-15'])).toEqual({
      items: ['Pie', 'Coffee'],
    });
    expect(qc2.setCalls).toHaveLength(1); // single boot hydration, no duplicate re-parses!
    expect(fetches).toBe(1);
    sync2.destroy();
  });

  test('a cold boot parses each stored record once and hands the engine the same data', () => {
    const store = createSyncKVStore('test.tanstack.parse');
    const record = { v: 1, updatedAt: 1_000, hash: 'h', etag: '', partition: 'session', data: { a: 1 } };
    const raw = JSON.stringify(record);
    store.set('r:["cart"]', raw);
    store.set('qk:["cart"]', '["cart"]');
    const { client, setCalls } = createMockQueryClient();

    const parse = spyOn(JSON, 'parse');
    try {
      const sync = createTanStackSync({
        id: 'test.tanstack.parse',
        store,
        queryClient: client,
        queries: {
          cart: defineTanStackQuery<{ a: number }>({
            queryKey: () => ['cart'],
            minIntervalMs: 1_000,
            request: () => ({ url: 'https://api.example.com/cart' }),
          }),
        },
      });
      expect(sync.queryOptions('cart').initialData?.()).toBe(setCalls[0]!.data as { a: number });
      expect(parse.mock.calls.filter(([text]) => text === raw)).toHaveLength(1);

      sync.clearSession();
      expect(sync.get('cart').data).toBeUndefined();
    } finally {
      parse.mockRestore();
    }
  });

  test('unchanged background poll triggers 0 JSON.parse & 0 QueryClient writes; explicit refetch/invalidate still hits network', async () => {
    let clock = 10_000;
    let parseCalls = 0;
    let fetchCalls = 0;
    let serverVersion = 1;
    const qc = createMockQueryClient();

    const transport: SyncTransport = {
      async fetchIfChanged(req): Promise<SyncTransportResult> {
        fetchCalls += 1;
        const hash = `sha-v${serverVersion}`;
        if (req.knownHash === hash) {
          return {
            status: 200,
            unchanged: true,
            cancelled: false,
            hash,
            etag: `"e${serverVersion}"`,
            body: '',
            durationMs: 4,
          };
        }
        return {
          status: 200,
          unchanged: false,
          cancelled: false,
          hash,
          etag: `"e${serverVersion}"`,
          body: JSON.stringify({ menu: [`Soup-v${serverVersion}`] }),
          durationMs: 9,
        };
      },
      cancel() {},
      cancelGroup() {},
    };

    const sync = createTanStackSync({
      id: 'test.ts.unchanged',
      queryClient: qc.client,
      transport,
      now: () => clock,
      queries: {
        catalog: defineTanStackQuery<{ menu: string[] }>({
          queryKey: () => ['catalog'] as const,
          minIntervalMs: 60_000,
          request: () => ({ url: 'https://api.example.com/v1/catalog' }),
          parse: (raw) => {
            parseCalls += 1;
            return JSON.parse(raw) as { menu: string[] };
          },
        }),
      },
    });

    const opts = sync.queryOptions('catalog');
    const firstRef = await opts.queryFn({ queryKey: opts.queryKey, signal: { aborted: false } });
    qc.client.setQueryData(opts.queryKey, firstRef, { updatedAt: clock });
    expect(parseCalls).toBe(1);
    expect(fetchCalls).toBe(1);
    const writesAfterFirst = qc.setCalls.length;

    // 1. Background poll past minIntervalMs returns unchanged -> 0 JSON.parse, 0 setQueryData!
    clock += 70_000;
    await sync.refresh('catalog', undefined, { priority: 'low' });
    expect(fetchCalls).toBe(2);
    expect(parseCalls).toBe(1);
    expect(qc.setCalls.length).toBe(writesAfterFirst);

    // 2. Subsequent mount calling queryFn sees engine already refreshed ahead -> skips duplicate HTTP,
    //    returns EXACT same object reference (O(1) in TanStack replaceEqualDeep).
    const sameRef = await opts.queryFn({ queryKey: opts.queryKey, signal: { aborted: false } });
    expect(sameRef).toBe(firstRef);
    expect(fetchCalls).toBe(2);

    // 3. Explicit invalidateQueries() within minIntervalMs MUST hit the network!
    serverVersion = 2;
    qc.invalidate(opts.queryKey);
    const v2 = await opts.queryFn({ queryKey: opts.queryKey, signal: { aborted: false } });
    expect(fetchCalls).toBe(3);
    expect(v2).toEqual({ menu: ['Soup-v2'] });

    sync.destroy();
  });

  test('1-hop screen prefetch populates QueryClient, cancels on checkout, and wires ctx.signal abort', async () => {
    const requestedUrls: string[] = [];
    const cancelledGroups: string[] = [];
    const cancelledIds: string[] = [];
    const pending = new Map<string, { id: string; d: ReturnType<typeof createDeferred<SyncTransportResult>> }>();

    const transport: SyncTransport = {
      fetchIfChanged(req) {
        requestedUrls.push(req.url);
        const d = createDeferred<SyncTransportResult>();
        pending.set(req.url, { id: req.requestId, d });
        return d.promise;
      },
      cancel(id) {
        cancelledIds.push(id);
        for (const [url, entry] of pending) {
          if (entry.id === id) {
            entry.d.resolve({
              status: 0,
              unchanged: false,
              cancelled: true,
              hash: '',
              etag: '',
              body: '',
              durationMs: 1,
            });
            pending.delete(url);
          }
        }
      },
      cancelGroup(group) {
        cancelledGroups.push(group);
        for (const [url, entry] of pending) {
          entry.d.resolve({
            status: 0,
            unchanged: false,
            cancelled: true,
            hash: '',
            etag: '',
            body: '',
            durationMs: 1,
          });
          pending.delete(url);
        }
      },
    };

    interface Ctx {
      today: string;
      tillMode: 'sell' | 'collect';
    }

    const qc = createMockQueryClient();
    const sync = createTanStackSync({
      id: 'test.ts.graph',
      queryClient: qc.client,
      transport,
      jitterSeed: (ctx: Ctx) => ctx.tillMode,
      queries: {
        profiles: defineTanStackQuery<string[]>({
          queryKey: () => ['profiles'] as const,
          minIntervalMs: 60_000,
          request: () => ({ url: 'https://api.example.com/v1/profiles' }),
        }),
        catalog: defineTanStackQuery<{ items: string[] }, { date: string }>({
          queryKey: (p) => ['catalog', p.date] as const,
          minIntervalMs: 60_000,
          request: (p) => ({ url: `https://api.example.com/v1/catalog?date=${p.date}` }),
        }),
      },
      screens: {
        lock: {
          needs: (_, r) => [r('profiles')],
          next: (ctx, r) => [r('catalog', { date: ctx.today })],
        },
        checkout: { pauseAllReads: true },
      },
    });

    sync.setScreen('lock', { today: '2026-12-15', tillMode: 'sell' });
    expect(requestedUrls).toEqual([
      'https://api.example.com/v1/profiles',
      'https://api.example.com/v1/catalog?date=2026-12-15',
    ]);

    pending.get('https://api.example.com/v1/catalog?date=2026-12-15')?.d.resolve({
      status: 200,
      unchanged: false,
      cancelled: false,
      hash: 'h-prefetched',
      etag: '',
      body: JSON.stringify({ items: ['Blood Orange Pie'] }),
      durationMs: 12,
    });
    await Bun.sleep(5);
    expect(qc.client.getQueryData(['catalog', '2026-12-15'])).toEqual({
      items: ['Blood Orange Pie'],
    });

    sync.setScreen('checkout', { today: '2026-12-15', tillMode: 'sell' });
    expect(cancelledGroups).toContain('screen:lock');

    // Aborting TanStack's ctx.signal cancels native request and rejects with SyncCancelledError.
    const ac = new AbortController();
    const opts = sync.queryOptions('profiles');
    const qPromise = opts.queryFn({
      queryKey: opts.queryKey,
      signal: ac.signal,
      meta: { force: true },
    });
    ac.abort();
    await expect(qPromise).rejects.toBeInstanceOf(SyncCancelledError);
    expect(cancelledIds.length).toBeGreaterThanOrEqual(1);

    sync.destroy();
  });

  test('active overlay does not cause failed refresh to overwrite QueryClient state, and pruneDaily cleans up', async () => {
    let clock = 20_000;
    const poll1 = createDeferred<SyncTransportResult>();
    const poll2 = createDeferred<SyncTransportResult>();
    let n = 0;
    const transport: SyncTransport = {
      fetchIfChanged() {
        n += 1;
        if (n === 1) return poll1.promise;
        if (n === 2) {
          return Promise.resolve({
            status: 500,
            unchanged: false,
            cancelled: false,
            hash: '',
            etag: '',
            body: 'server error',
            durationMs: 5,
          });
        }
        return poll2.promise;
      },
      cancel() {},
      cancelGroup() {},
    };

    const qc = createMockQueryClient();
    const sync = createTanStackSync({
      id: 'test.ts.overlay',
      queryClient: qc.client,
      transport,
      now: () => clock,
      queries: {
        statuses: defineTanStackQuery<Record<string, string>, { date: string }>({
          queryKey: (p) => ['collect', 'statuses', p.date] as const,
          minIntervalMs: 0,
          partition: 'daily',
          dailyKey: (p) => p.date,
          request: (p) => ({ url: `https://api.example.com/statuses?d=${p.date}` }),
        }),
      },
    });

    sync.engine.setData('statuses', { date: '2026-12-15' }, { child1: 'not_collected' });
    const p1 = sync.refresh('statuses', { date: '2026-12-15' }, { priority: 'low' });

    const release = sync.applyOverlay('statuses', { date: '2026-12-15' }, 'c1', (prev) => ({
      ...(prev ?? {}),
      child1: 'collected',
    }));
    expect(qc.client.getQueryData(['collect', 'statuses', '2026-12-15'])).toEqual({
      child1: 'collected',
    });

    const writesBeforeFail = qc.setCalls.length;
    release({ waitForNextSync: true });

    // Stale Poll #1 finishes -> QueryClient keeps 'collected'.
    poll1.resolve({
      status: 200,
      unchanged: false,
      cancelled: false,
      hash: 'h-stale',
      etag: '',
      body: JSON.stringify({ child1: 'not_collected' }),
      durationMs: 15,
    });
    await p1;
    expect(qc.client.getQueryData(['collect', 'statuses', '2026-12-15'])).toEqual({
      child1: 'collected',
    });

    // Failed refresh #2 (HTTP 500) must NOT write to QueryClient and must surface SyncHttpError.
    const opts = sync.queryOptions('statuses', { date: '2026-12-15' });
    await expect(
      opts.queryFn({ queryKey: opts.queryKey, signal: { aborted: false }, meta: { force: true } }),
    ).rejects.toBeInstanceOf(SyncHttpError);
    expect(qc.setCalls.length).toBe(writesBeforeFail + 1); // only Poll #1's commit, ZERO from error #2!

    // Fresh Poll #3 confirms -> overlay drops cleanly.
    const p3 = sync.refresh('statuses', { date: '2026-12-15' }, { priority: 'low' });
    poll2.resolve({
      status: 200,
      unchanged: false,
      cancelled: false,
      hash: 'h-fresh',
      etag: '',
      body: JSON.stringify({ child1: 'collected' }),
      durationMs: 8,
    });
    await p3;
    expect(sync.get('statuses', { date: '2026-12-15' }).meta.overlayCount).toBe(0);

    // Midnight prune cancels and removes from both MMKV and QueryClient.
    expect(sync.pruneDaily('2026-12-16')).toBe(1);
    expect(qc.cancelCalls).toContain(JSON.stringify(['collect', 'statuses', '2026-12-15']));
    expect(qc.client.getQueryData(['collect', 'statuses', '2026-12-15'])).toBeUndefined();

    sync.destroy();
  });
});
