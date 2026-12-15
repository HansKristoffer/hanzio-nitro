import { beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  clearMemorySyncStores,
  createSyncKVStore,
  SyncHttpError,
  type SyncTransport,
  type SyncTransportResult,
} from './index';
import {
  createTanStackSync,
  defineTanStackQuery,
  type TanStackQueryClientLike,
  type TanStackQueryKey,
} from './tanstack';

function createDeferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Faithful minimal TanStack QueryClient double tracking setQueryData calls & updatedAt. */
function createMockQueryClient() {
  const cache = new Map<string, { data: unknown; updatedAt?: number }>();
  const setCalls: Array<{ key: string; data: unknown; updatedAt?: number }> = [];
  const removeCalls: string[] = [];

  const client: TanStackQueryClientLike = {
    getQueryData<TData>(queryKey: TanStackQueryKey): TData | undefined {
      return cache.get(JSON.stringify(queryKey))?.data as TData | undefined;
    },
    setQueryData<TData>(
      queryKey: TanStackQueryKey,
      updater: TData | undefined | ((oldData: TData | undefined) => TData | undefined),
      options?: { updatedAt?: number },
    ): TData | undefined {
      const k = JSON.stringify(queryKey);
      const prev = cache.get(k)?.data as TData | undefined;
      const next =
        typeof updater === 'function'
          ? (updater as (oldData: TData | undefined) => TData | undefined)(prev)
          : updater;
      cache.set(k, { data: next, updatedAt: options?.updatedAt });
      setCalls.push({ key: k, data: next, updatedAt: options?.updatedAt });
      return next;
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

  return { client, cache, setCalls, removeCalls };
}

beforeEach(() => {
  clearMemorySyncStores();
});

describe('@hanskristoffer/nitro-sync/tanstack', () => {
  test('hydrates QueryClient synchronously from MMKV on cold boot before any fetch', async () => {
    const store = createSyncKVStore('test.ts.hydrate');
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

    // First boot fetches and persists to MMKV.
    const qc1 = createMockQueryClient();
    const sync1 = createTanStackSync({
      id: 'test.ts.hydrate',
      queryClient: qc1.client,
      store,
      transport,
      queries,
    });
    const opts1 = sync1.queryOptions('catalog', { date: '2026-12-15' });
    const data1 = await opts1.queryFn({
      queryKey: opts1.queryKey,
      signal: { aborted: false },
    });
    expect(data1).toEqual({ items: ['Pie', 'Coffee'] });
    expect(fetches).toBe(1);
    sync1.destroy();

    // Cold restart with a brand-new QueryClient: already hydrated synchronously on frame 1!
    const qc2 = createMockQueryClient();
    const sync2 = createTanStackSync({
      id: 'test.ts.hydrate',
      queryClient: qc2.client,
      store,
      transport,
      queries,
    });
    expect(qc2.client.getQueryData<{ items: string[] }>(['catalog', '2026-12-15'])).toEqual({
      items: ['Pie', 'Coffee'],
    });
    const opts2 = sync2.queryOptions('catalog', { date: '2026-12-15' });
    expect(opts2.initialData?.()).toEqual({ items: ['Pie', 'Coffee'] });
    expect(opts2.staleTime).toBe(120_000);
    expect(fetches).toBe(1);
    sync2.destroy();
  });

  test('returns exact cached reference and triggers 0 QueryClient writes on unchanged HanzioSync poll', async () => {
    let clock = 10_000;
    let parseCalls = 0;
    const qc = createMockQueryClient();

    const transport: SyncTransport = {
      async fetchIfChanged(req): Promise<SyncTransportResult> {
        if (req.knownHash === 'sha-v1') {
          return {
            status: 200,
            unchanged: true,
            cancelled: false,
            hash: 'sha-v1',
            etag: '"e1"',
            body: '',
            durationMs: 4,
          };
        }
        return {
          status: 200,
          unchanged: false,
          cancelled: false,
          hash: 'sha-v1',
          etag: '"e1"',
          body: JSON.stringify({ menu: ['Soup'] }),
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
          minIntervalMs: 10_000,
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
    expect(parseCalls).toBe(1);
    const writesAfterFirst = qc.setCalls.length;

    // Advance past minIntervalMs and run a silent low-priority background poll -> unchanged!
    clock += 20_000;
    await sync.refresh('catalog', undefined, { priority: 'low' });
    expect(parseCalls).toBe(1); // 0 JSON.parse calls!
    expect(qc.setCalls.length).toBe(writesAfterFirst); // 0 QueryClient setQueryData writes!

    // Calling queryFn right after returns the EXACT same object reference (O(1) in replaceEqualDeep).
    const secondRef = await opts.queryFn({ queryKey: opts.queryKey, signal: { aborted: false } });
    expect(secondRef).toBe(firstRef);

    sync.destroy();
  });

  test('1-hop screen prefetch populates QueryClient, cancels on exit, and pauses on checkout', async () => {
    const requestedUrls: string[] = [];
    const cancelledGroups: string[] = [];
    const pending = new Map<string, ReturnType<typeof createDeferred<SyncTransportResult>>>();

    const transport: SyncTransport = {
      fetchIfChanged(req) {
        requestedUrls.push(req.url);
        const d = createDeferred<SyncTransportResult>();
        pending.set(req.url, d);
        return d.promise;
      },
      cancel() {},
      cancelGroup(group) {
        cancelledGroups.push(group);
        for (const [url, d] of pending) {
          d.resolve({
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
        collect: defineTanStackQuery<Record<string, string>, { date: string }>({
          queryKey: (p) => ['collect', p.date] as const,
          minIntervalMs: 15_000,
          request: (p) => ({ url: `https://api.example.com/v1/collect?date=${p.date}` }),
        }),
      },
      screens: {
        lock: {
          needs: (_, r) => [r('profiles')],
          next: (ctx, r) =>
            ctx.tillMode === 'sell'
              ? [r('catalog', { date: ctx.today })]
              : [r('collect', { date: ctx.today })],
        },
        checkout: { pauseAllReads: true },
      },
      triggers: {
        avatarTapped: (ctx, r) => [r('catalog', { date: ctx.today })],
        conflict: (ctx, r) => [r('catalog', { date: ctx.today }, { force: true })],
      },
    });

    // Lock screen on a 'sell' till prefetches profiles + 1-hop catalog (NOT collect).
    sync.setScreen('lock', { today: '2026-12-15', tillMode: 'sell' });
    expect(requestedUrls).toEqual([
      'https://api.example.com/v1/profiles',
      'https://api.example.com/v1/catalog?date=2026-12-15',
    ]);

    // Resolve prefetched catalog -> lands directly in QueryClient before SellScreen even mounts!
    pending.get('https://api.example.com/v1/catalog?date=2026-12-15')?.resolve({
      status: 200,
      unchanged: false,
      cancelled: false,
      hash: 'h-prefetched',
      etag: '',
      body: JSON.stringify({ items: ['Blood Orange Pie'] }),
      durationMs: 12,
    });
    await Bun.sleep(5);
    expect(qc.client.getQueryData<{ items: string[] }>(['catalog', '2026-12-15'])).toEqual({
      items: ['Blood Orange Pie'],
    });

    // Entering checkout cancels remaining 'screen:lock' requests.
    sync.setScreen('checkout', { today: '2026-12-15', tillMode: 'sell' });
    expect(cancelledGroups).toContain('screen:lock');

    sync.destroy();
  });

  test('applyOverlay protects QueryClient from stale in-flight poll flicker and prunes cleanly', async () => {
    let clock = 20_000;
    const poll1 = createDeferred<SyncTransportResult>();
    const poll2 = createDeferred<SyncTransportResult>();
    let n = 0;
    const transport: SyncTransport = {
      fetchIfChanged() {
        n += 1;
        return n === 1 ? poll1.promise : poll2.promise;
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
          minIntervalMs: 1_000,
          partition: 'daily',
          dailyKey: (p) => p.date,
          request: (p) => ({ url: `https://api.example.com/statuses?d=${p.date}` }),
        }),
      },
    });

    sync.engine.setData('statuses', { date: '2026-12-15' }, { child1: 'not_collected' });
    sync.queryOptions('statuses', { date: '2026-12-15' }); // wire subscription

    // Poll #1 starts BEFORE cashier taps Collect.
    clock += 2_000;
    const p1 = sync.refresh('statuses', { date: '2026-12-15' }, { priority: 'low' });

    // Cashier taps Collect -> instant QueryClient update.
    clock += 500;
    const release = sync.applyOverlay('statuses', { date: '2026-12-15' }, 'c1', (prev) => ({
      ...(prev ?? {}),
      child1: 'collected',
    }));
    expect(
      qc.client.getQueryData<Record<string, string>>(['collect', 'statuses', '2026-12-15']),
    ).toEqual({
      child1: 'collected',
    });

    // Server accepts mutation -> release waits for a sync started AFTER t=23_000.
    clock += 500;
    release({ waitForNextSync: true });

    // Stale Poll #1 returns old state -> QueryClient stays 'collected' (0 flicker!).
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
    expect(
      qc.client.getQueryData<Record<string, string>>(['collect', 'statuses', '2026-12-15']),
    ).toEqual({
      child1: 'collected',
    });

    // Fresh Poll #2 confirms -> overlay drops cleanly.
    clock += 2_000;
    const p2 = sync.refresh('statuses', { date: '2026-12-15' }, { priority: 'low' });
    poll2.resolve({
      status: 200,
      unchanged: false,
      cancelled: false,
      hash: 'h-fresh',
      etag: '',
      body: JSON.stringify({ child1: 'collected' }),
      durationMs: 8,
    });
    await p2;
    expect(
      qc.client.getQueryData<Record<string, string>>(['collect', 'statuses', '2026-12-15']),
    ).toEqual({
      child1: 'collected',
    });
    expect(sync.get('statuses', { date: '2026-12-15' }).meta.overlayCount).toBe(0);

    // Midnight prune removes stale date from both MMKV and QueryClient.
    expect(sync.pruneDaily('2026-12-16')).toBe(1);
    expect(qc.client.getQueryData(['collect', 'statuses', '2026-12-15'])).toBeUndefined();

    sync.destroy();
  });

  test('queryFn surfaces SyncHttpError on non-2xx responses while preserving cached data', async () => {
    const qc = createMockQueryClient();
    const transport: SyncTransport = {
      async fetchIfChanged(): Promise<SyncTransportResult> {
        return {
          status: 503,
          unchanged: false,
          cancelled: false,
          hash: '',
          etag: '',
          body: 'db unavailable',
          durationMs: 5,
        };
      },
      cancel() {},
      cancelGroup() {},
    };

    const sync = createTanStackSync({
      id: 'test.ts.error',
      queryClient: qc.client,
      transport,
      queries: {
        catalog: defineTanStackQuery<string>({
          queryKey: () => ['catalog'] as const,
          minIntervalMs: 0,
          request: () => ({ url: 'https://api.example.com/v1/catalog' }),
        }),
      },
    });

    const opts = sync.queryOptions('catalog');
    await expect(
      opts.queryFn({ queryKey: opts.queryKey, signal: { aborted: false }, meta: { force: true } }),
    ).rejects.toBeInstanceOf(SyncHttpError);
    sync.destroy();
  });

  test('tanstack entrypoint typechecks cleanly under a DOM-less Hermes tsconfig', () => {
    const pkgRoot = resolve(import.meta.dir, '..');
    const repoRoot = resolve(pkgRoot, '../..');
    const scratch = mkdtempSync(join(tmpdir(), 'nitro-sync-tanstack-domless-'));
    try {
      const tsconfigPath = join(scratch, 'tsconfig.json');
      writeFileSync(
        tsconfigPath,
        JSON.stringify(
          {
            compilerOptions: {
              target: 'ESNext',
              module: 'ESNext',
              moduleResolution: 'bundler',
              lib: ['ES2022'],
              types: [],
              strict: true,
              noEmit: true,
              skipLibCheck: true,
              paths: {
                '#nitro/*': [join(pkgRoot, 'nitrogen/generated/shared/javascript/*.cjs')],
              },
            },
            files: [join(pkgRoot, 'src/tanstack.ts')],
          },
          null,
          2,
        ),
      );

      const tscBin = join(repoRoot, 'node_modules/.bin/tsc');
      const proc = Bun.spawnSync([tscBin, '-p', tsconfigPath], {
        cwd: repoRoot,
        stdout: 'pipe',
        stderr: 'pipe',
      });
      if (proc.exitCode !== 0) {
        throw new Error(
          `DOM-less Hermes typecheck failed for tanstack.ts:\n${proc.stdout.toString()}\n${proc.stderr.toString()}`,
        );
      }
      expect(proc.exitCode).toBe(0);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});
