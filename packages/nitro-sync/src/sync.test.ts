import { beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  clearMemorySyncStores,
  createFetchTransport,
  createSyncEngine,
  createSyncKVStore,
  defineResource,
  deterministicJitterFactor,
  SyncHttpError,
  type SyncTransport,
  type SyncTransportRequest,
  type SyncTransportResult,
} from './index';

function createDeferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  clearMemorySyncStores();
});

describe('@hanskristoffer/nitro-sync', () => {
  test('hydrates synchronously from KV across cold restarts without network wait', async () => {
    let fetchCalls = 0;
    const store = createSyncKVStore('test.hydration');
    const transport: SyncTransport = {
      async fetchIfChanged(req): Promise<SyncTransportResult> {
        fetchCalls += 1;
        return {
          status: 200,
          unchanged: false,
          cancelled: false,
          hash: 'hash-v1',
          etag: '"v1"',
          body: JSON.stringify({ items: ['Pie', 'Soup'] }),
          durationMs: 12,
        };
      },
      cancel() {},
      cancelGroup() {},
    };

    const resources = {
      catalog: defineResource<{ items: string[] }, { date: string }>({
        key: (p) => `catalog:${p.date}`,
        minIntervalMs: 60_000,
        partition: 'daily',
        dailyKey: (p) => p.date,
        request: (p) => ({ url: `https://api.example.com/v1/catalog?date=${p.date}` }),
      }),
    };

    const firstBoot = createSyncEngine({ id: 'test.hydration', store, transport, resources });
    expect(firstBoot.get('catalog', { date: '2026-12-15' }).data).toBeUndefined();
    await firstBoot.refresh('catalog', { date: '2026-12-15' });
    expect(fetchCalls).toBe(1);
    firstBoot.destroy();

    // Simulate cold restart with a brand-new engine reading the same synchronous KV store.
    const secondBoot = createSyncEngine({ id: 'test.hydration', store, transport, resources });
    const snap = secondBoot.get('catalog', { date: '2026-12-15' });
    expect(snap.data).toEqual({ items: ['Pie', 'Soup'] });
    expect(snap.meta.hash).toBe('hash-v1');
    expect(snap.meta.etag).toBe('"v1"');
    expect(fetchCalls).toBe(1);
    secondBoot.destroy();
  });

  test('skips JSON.parse, onUpdated, and subscriber notifications on unchanged background refresh', async () => {
    let clock = 1_000;
    let parseCount = 0;
    let updatedCount = 0;
    let notifyCount = 0;
    const seenRequests: SyncTransportRequest[] = [];

    const transport: SyncTransport = {
      async fetchIfChanged(req): Promise<SyncTransportResult> {
        seenRequests.push(req);
        if (req.knownHash === 'hash-v1') {
          return {
            status: 200,
            unchanged: true,
            cancelled: false,
            hash: 'hash-v1',
            etag: '"e1"',
            body: '',
            durationMs: 5,
          };
        }
        return {
          status: 200,
          unchanged: false,
          cancelled: false,
          hash: 'hash-v1',
          etag: '"e1"',
          body: JSON.stringify({ count: 42 }),
          durationMs: 10,
        };
      },
      cancel() {},
      cancelGroup() {},
    };

    const engine = createSyncEngine({
      id: 'test.unchanged',
      transport,
      now: () => clock,
      resources: {
        catalog: defineResource<{ count: number }>({
          key: () => 'catalog',
          minIntervalMs: 10_000,
          request: () => ({ url: 'https://api.example.com/v1/catalog' }),
          parse: (raw) => {
            parseCount += 1;
            return JSON.parse(raw) as { count: number };
          },
          onUpdated: () => {
            updatedCount += 1;
          },
        }),
      },
    });

    await engine.refresh('catalog', undefined);
    expect(parseCount).toBe(1);
    expect(updatedCount).toBe(1);

    const unsub = engine.subscribe('catalog', undefined, () => {
      notifyCount += 1;
    });

    // Advance past minIntervalMs and trigger a silent low-priority background refresh.
    clock += 20_000;
    await engine.refresh('catalog', undefined, { priority: 'low' });

    expect(seenRequests).toHaveLength(2);
    expect(seenRequests[1]!.knownHash).toBe('hash-v1');
    expect(seenRequests[1]!.knownEtag).toBe('"e1"');
    expect(parseCount).toBe(1); // never re-parsed!
    expect(updatedCount).toBe(1); // never re-ran onUpdated!
    expect(notifyCount).toBe(0); // 0 React re-renders!

    unsub();
    engine.destroy();
  });

  test('1-hop screen graph fetches only reachable resources, cancels on exit, and pauses on checkout', async () => {
    const requestedUrls: string[] = [];
    const cancelledGroups: string[] = [];
    const pendingByUrl = new Map<string, ReturnType<typeof createDeferred<SyncTransportResult>>>();

    const transport: SyncTransport = {
      fetchIfChanged(req) {
        requestedUrls.push(req.url);
        const deferred = createDeferred<SyncTransportResult>();
        pendingByUrl.set(req.url, deferred);
        return deferred.promise;
      },
      cancel() {},
      cancelGroup(group) {
        cancelledGroups.push(group);
        for (const [url, d] of pendingByUrl) {
          d.resolve({
            status: 0,
            unchanged: false,
            cancelled: true,
            hash: '',
            etag: '',
            body: '',
            durationMs: 1,
          });
          pendingByUrl.delete(url);
        }
      },
    };

    interface Ctx {
      tillMode: 'sell' | 'collect';
      hasGroups: boolean;
      basketCount: number;
    }

    const engine = createSyncEngine({
      id: 'test.graph',
      transport,
      jitterSeed: (ctx: Ctx) => ctx.tillMode,
      resources: {
        profiles: defineResource<string[]>({
          key: () => 'profiles',
          minIntervalMs: 60_000,
          request: () => ({ url: 'https://api.example.com/v1/profiles' }),
        }),
        catalog: defineResource<string[]>({
          key: () => 'catalog',
          minIntervalMs: 60_000,
          request: () => ({ url: 'https://api.example.com/v1/catalog' }),
        }),
        collectStatuses: defineResource<string[]>({
          key: () => 'collect',
          minIntervalMs: 15_000,
          request: () => ({ url: 'https://api.example.com/v1/collect/statuses' }),
        }),
        groups: defineResource<string[]>({
          key: () => 'groups',
          minIntervalMs: 60_000,
          request: () => ({ url: 'https://api.example.com/v1/groups' }),
        }),
        adyen: defineResource<string[]>({
          key: () => 'adyen',
          minIntervalMs: 60_000,
          request: () => ({ url: 'https://api.example.com/v1/adyen' }),
        }),
      },
      screens: {
        lock: {
          needs: (_, r) => [r('profiles')],
          next: (ctx, r) => (ctx.tillMode === 'sell' ? [r('catalog')] : [r('collectStatuses')]),
        },
        sell: {
          needs: (_, r) => [r('catalog')],
          next: (ctx, r) => [
            ...(ctx.hasGroups ? [r('groups')] : []),
            ...(ctx.basketCount > 0 ? [r('adyen')] : []),
          ],
        },
        checkout: {
          pauseAllReads: true,
        },
      },
      triggers: {
        basketStarted: (_, r) => [r('adyen')],
        conflict: (_, r) => [r('catalog', undefined, { force: true })],
      },
    });

    // Entering lock on a 'sell' till fetches profiles (needs) + catalog (1-hop next), NOT collect!
    engine.setScreen('lock', { tillMode: 'sell', hasGroups: false, basketCount: 0 });
    expect(requestedUrls).toEqual([
      'https://api.example.com/v1/profiles',
      'https://api.example.com/v1/catalog',
    ]);

    // Switching to checkout cancels in-flight 'screen:lock' requests and blocks non-forced triggers.
    engine.setScreen('checkout', { tillMode: 'sell', hasGroups: false, basketCount: 1 });
    expect(cancelledGroups).toContain('screen:lock');

    const beforeTriggerCount = requestedUrls.length;
    await engine.emit('basketStarted'); // non-forced -> skipped while checkout pauses reads
    expect(requestedUrls.length).toBe(beforeTriggerCount);

    // Forced trigger (e.g. serverConflict) still runs even on checkout.
    const conflictPromise = engine.emit('conflict');
    expect(requestedUrls[requestedUrls.length - 1]).toBe('https://api.example.com/v1/catalog');
    pendingByUrl.get('https://api.example.com/v1/catalog')?.resolve({
      status: 200,
      unchanged: false,
      cancelled: false,
      hash: 'h2',
      etag: '',
      body: '["Pie"]',
      durationMs: 5,
    });
    await conflictPromise;

    engine.destroy();
  });

  test('enforces maxBackgroundConcurrency and deduplicates in-flight requests', async () => {
    let activeNow = 0;
    let peakActive = 0;
    let totalStarts = 0;
    const deferreds: Array<ReturnType<typeof createDeferred<SyncTransportResult>>> = [];

    const transport: SyncTransport = {
      fetchIfChanged() {
        totalStarts += 1;
        activeNow += 1;
        peakActive = Math.max(peakActive, activeNow);
        const d = createDeferred<SyncTransportResult>();
        deferreds.push(d);
        return d.promise.finally(() => {
          activeNow -= 1;
        });
      },
      cancel() {},
      cancelGroup() {},
    };

    const engine = createSyncEngine({
      id: 'test.concurrency',
      transport,
      maxBackgroundConcurrency: 2,
      resources: {
        cat: defineResource<{ id: string }, { id: string }>({
          key: (p) => `cat:${p.id}`,
          minIntervalMs: 60_000,
          request: (p) => ({ url: `https://api.example.com/cat/${p.id}` }),
        }),
      },
    });

    // Queue 4 distinct low-priority prefetches + 1 duplicate of 'a'.
    const p1 = engine.refresh('cat', { id: 'a' }, { priority: 'low' });
    const p1Dup = engine.refresh('cat', { id: 'a' }, { priority: 'low' });
    const p2 = engine.refresh('cat', { id: 'b' }, { priority: 'low' });
    const p3 = engine.refresh('cat', { id: 'c' }, { priority: 'low' });
    const p4 = engine.refresh('cat', { id: 'd' }, { priority: 'low' });

    expect(peakActive).toBe(2);
    expect(totalStarts).toBe(2);

    let resolved = 0;
    while (resolved < 4) {
      while (deferreds.length === 0) {
        await Bun.sleep(1);
      }
      const next = deferreds.shift()!;
      resolved += 1;
      next.resolve({
        status: 200,
        unchanged: false,
        cancelled: false,
        hash: `h-${resolved}`,
        etag: '',
        body: JSON.stringify({ id: 'ok' }),
        durationMs: 2,
      });
    }

    await Promise.all([p1, p1Dup, p2, p3, p4]);
    expect(peakActive).toBe(2);
    expect(totalStarts).toBe(4); // duplicate 'a' was deduplicated!
    engine.destroy();
  });

  test('optimistic overlay prevents stale in-flight poll flicker and releases after fresh sync', async () => {
    let clock = 10_000;
    const firstPoll = createDeferred<SyncTransportResult>();
    const secondPoll = createDeferred<SyncTransportResult>();
    let call = 0;

    const transport: SyncTransport = {
      fetchIfChanged() {
        call += 1;
        return call === 1 ? firstPoll.promise : secondPoll.promise;
      },
      cancel() {},
      cancelGroup() {},
    };

    const engine = createSyncEngine({
      id: 'test.overlay',
      transport,
      now: () => clock,
      resources: {
        statuses: defineResource<Record<string, string>>({
          key: () => 'statuses',
          minIntervalMs: 1_000,
          request: () => ({ url: 'https://api.example.com/statuses' }),
        }),
      },
    });

    engine.setData('statuses', undefined, { child1: 'not_collected' });

    // Background poll #1 starts at t=10_000 BEFORE user taps Collect.
    clock += 2_000;
    const poll1Promise = engine.refresh('statuses', undefined, { priority: 'low' });

    // User taps Collect at t=12_500 -> instant optimistic overlay (<1 ms).
    clock += 500;
    const release = engine.applyOverlay('statuses', undefined, 'collect:child1', (prev) => ({
      ...(prev ?? {}),
      child1: 'collected',
    }));
    expect(engine.get('statuses').data).toEqual({ child1: 'collected' });
    expect(engine.get('statuses').meta.overlayCount).toBe(1);

    // Outbox POST succeeds at t=13_000; release waits for a sync started AFTER t=13_000.
    clock += 500;
    release({ waitForNextSync: true });

    // Stale poll #1 (started at t=12_000) finishes with OLD server state -> overlay protects UI!
    firstPoll.resolve({
      status: 200,
      unchanged: false,
      cancelled: false,
      hash: 'h-stale',
      etag: '',
      body: JSON.stringify({ child1: 'not_collected' }),
      durationMs: 20,
    });
    await poll1Promise;
    expect(engine.get('statuses').data).toEqual({ child1: 'collected' });
    expect(engine.get('statuses').meta.overlayCount).toBe(1);

    // Fresh poll #2 starts at t=15_000 (AFTER release) and confirms server state -> overlay drops.
    clock += 2_000;
    const poll2Promise = engine.refresh('statuses', undefined, { priority: 'low' });
    secondPoll.resolve({
      status: 200,
      unchanged: false,
      cancelled: false,
      hash: 'h-fresh',
      etag: '',
      body: JSON.stringify({ child1: 'collected' }),
      durationMs: 10,
    });
    await poll2Promise;
    expect(engine.get('statuses').data).toEqual({ child1: 'collected' });
    expect(engine.get('statuses').meta.overlayCount).toBe(0);

    engine.destroy();
  });

  test('screen-scoped poll pauses when idle and resumes on markUserActivity', async () => {
    let clock = 50_000;
    let pollCalls = 0;

    const transport: SyncTransport = {
      async fetchIfChanged(): Promise<SyncTransportResult> {
        pollCalls += 1;
        return {
          status: 200,
          unchanged: false,
          cancelled: false,
          hash: `h-${pollCalls}`,
          etag: '',
          body: JSON.stringify({ tick: pollCalls }),
          durationMs: 1,
        };
      },
      cancel() {},
      cancelGroup() {},
    };

    const engine = createSyncEngine({
      id: 'test.poll-idle',
      transport,
      now: () => clock,
      activeTouchCooldownMs: 0,
      resources: {
        live: defineResource<{ tick: number }>({
          key: () => 'live',
          minIntervalMs: 0,
          request: () => ({ url: 'https://api.example.com/live' }),
        }),
      },
      screens: {
        collect: {
          poll: {
            targets: (_, r) => [r('live')],
            everyMs: 30,
            jitterRatio: 0,
            pauseAfterIdleMs: 5_000,
          },
        },
      },
    });

    engine.setScreen('collect', undefined);
    await Bun.sleep(50);
    expect(pollCalls).toBeGreaterThanOrEqual(1);

    // Advance clock past pauseAfterIdleMs -> next tick pauses polling.
    clock += 10_000;
    await Bun.sleep(50);
    const pausedCalls = pollCalls;
    expect(engine.getStatus().isPausedForIdle).toBe(true);

    // Wait while idle -> 0 additional requests.
    await Bun.sleep(60);
    expect(pollCalls).toBe(pausedCalls);

    // User touches screen -> resumes immediately with a catch-up poll.
    engine.markUserActivity();
    await Bun.sleep(20);
    expect(engine.getStatus().isPausedForIdle).toBe(false);
    expect(pollCalls).toBeGreaterThan(pausedCalls);

    engine.destroy();
  });

  test('pruneDaily removes stale days and clearSession wipes session data', () => {
    const store = createSyncKVStore('test.partitions');
    const engine = createSyncEngine({
      id: 'test.partitions',
      store,
      resources: {
        catalog: defineResource<string, { date: string }>({
          key: (p) => `catalog:${p.date}`,
          minIntervalMs: 60_000,
          partition: 'daily',
          dailyKey: (p) => p.date,
          request: (p) => ({ url: `https://api.example.com/cat?d=${p.date}` }),
        }),
        profile: defineResource<string>({
          key: () => 'profile',
          minIntervalMs: 60_000,
          partition: 'session',
          request: () => ({ url: 'https://api.example.com/profile' }),
        }),
        deviceCfg: defineResource<string>({
          key: () => 'device-cfg',
          minIntervalMs: 60_000,
          partition: 'forever',
          request: () => ({ url: 'https://api.example.com/cfg' }),
        }),
      },
    });

    engine.setData('catalog', { date: '2026-12-14' }, 'yesterday');
    engine.setData('catalog', { date: '2026-12-15' }, 'today');
    engine.setData('profile', undefined, 'cashier-1');
    engine.setData('deviceCfg', undefined, 'elo-15');

    expect(engine.pruneDaily('2026-12-15')).toBe(1);
    expect(engine.get('catalog', { date: '2026-12-14' }).data).toBeUndefined();
    expect(engine.get('catalog', { date: '2026-12-15' }).data).toBe('today');

    engine.clearSession();
    expect(engine.get('profile').data).toBeUndefined();
    expect(engine.get('catalog', { date: '2026-12-15' }).data).toBe('today');
    expect(engine.get('deviceCfg').data).toBe('elo-15');
    engine.destroy();
  });

  test('createFetchTransport supports 304 ETag, SHA-256 unchanged skip, error status, and cancelGroup', async () => {
    const sentIfNoneMatch: Array<string | null> = [];
    const transport = createFetchTransport(async (url, init) => {
      const headers = new Headers(init?.headers);
      sentIfNoneMatch.push(headers.get('if-none-match'));

      if (url.endsWith('/etag') && headers.get('if-none-match') === '"abc"') {
        return new Response(null, { status: 304, headers: { ETag: '"abc"' } });
      }
      if (url.endsWith('/fail')) {
        return new Response('unauthorized', { status: 401 });
      }
      if (url.endsWith('/slow')) {
        return new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener?.('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        });
      }
      return new Response('{"ok":true}', { status: 200, headers: { ETag: '"abc"' } });
    });

    // 1. First fetch returns body + SHA-256 hash + ETag.
    const r1 = await transport.fetchIfChanged({
      requestId: 'r1',
      group: 'g1',
      url: 'https://api.example.com/catalog',
    });
    expect(r1.status).toBe(200);
    expect(r1.unchanged).toBe(false);
    expect(r1.body).toBe('{"ok":true}');
    expect(r1.hash).toHaveLength(64);
    expect(r1.etag).toBe('"abc"');

    // 2. Identical response with matching knownHash returns unchanged: true and empty body.
    const r2 = await transport.fetchIfChanged({
      requestId: 'r2',
      group: 'g1',
      url: 'https://api.example.com/catalog',
      knownHash: r1.hash,
    });
    expect(r2.status).toBe(200);
    expect(r2.unchanged).toBe(true);
    expect(r2.body).toBe('');

    // 3. ETag 304 short-circuit.
    const r3 = await transport.fetchIfChanged({
      requestId: 'r3',
      group: 'g1',
      url: 'https://api.example.com/etag',
      knownHash: r1.hash,
      knownEtag: '"abc"',
    });
    expect(r3.status).toBe(304);
    expect(r3.unchanged).toBe(true);
    expect(sentIfNoneMatch[2]).toBe('"abc"');

    // 4. Non-2xx surfaces status + body (and SyncEngine records SyncHttpError without wiping cache).
    const r4 = await transport.fetchIfChanged({
      requestId: 'r4',
      group: 'g1',
      url: 'https://api.example.com/fail',
    });
    expect(r4.status).toBe(401);
    expect(r4.unchanged).toBe(false);

    // 5. cancelGroup aborts in-flight requests cleanly.
    const slowPromise = transport.fetchIfChanged({
      requestId: 'r5',
      group: 'screen:collect',
      url: 'https://api.example.com/slow',
    });
    transport.cancelGroup('screen:collect');
    const r5 = await slowPromise;
    expect(r5.cancelled).toBe(true);
    expect(r5.status).toBe(0);

    // 6. Engine preserves cached data when a refresh receives HTTP 401.
    const errEngine = createSyncEngine({
      id: 'test.http-error',
      transport,
      resources: {
        failing: defineResource<string>({
          key: () => 'failing',
          minIntervalMs: 0,
          request: () => ({ url: 'https://api.example.com/fail' }),
        }),
      },
    });
    errEngine.setData('failing', undefined, 'cached-ok');
    await errEngine.refresh('failing', undefined, { force: true });
    const snap = errEngine.get('failing');
    expect(snap.data).toBe('cached-ok'); // cache preserved!
    expect(snap.meta.error).toBeInstanceOf(SyncHttpError);
    expect((snap.meta.error as SyncHttpError).status).toBe(401);
    errEngine.destroy();
  });

  test('deterministicJitterFactor spreads distinct device IDs evenly within [-1, 1]', () => {
    const a = deterministicJitterFactor('till-001', 'collect');
    const b = deterministicJitterFactor('till-002', 'collect');
    const aRepeat = deterministicJitterFactor('till-001', 'collect');
    expect(a).toBe(aRepeat);
    expect(a).not.toBe(b);
    expect(a).toBeGreaterThanOrEqual(-1);
    expect(a).toBeLessThanOrEqual(1);
    expect(b).toBeGreaterThanOrEqual(-1);
    expect(b).toBeLessThanOrEqual(1);
  });

  test('entrypoint typechecks cleanly under a DOM-less Hermes tsconfig', () => {
    const pkgRoot = resolve(import.meta.dir, '..');
    const repoRoot = resolve(pkgRoot, '../..');
    const scratch = mkdtempSync(join(tmpdir(), 'nitro-sync-domless-'));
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
            files: [join(pkgRoot, 'src/index.ts')],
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
          `DOM-less Hermes typecheck failed:\n${proc.stdout.toString()}\n${proc.stderr.toString()}`,
        );
      }
      expect(proc.exitCode).toBe(0);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});
