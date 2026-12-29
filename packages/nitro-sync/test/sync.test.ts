import { beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { rolldown } from 'rolldown';
import {
  clearMemorySyncStores,
  createFetchTransport,
  createSyncEngine,
  createSyncKVStore,
  defineResource,
  deterministicJitterFactor,
  SyncCancelledError,
  SyncHttpError,
  type SyncTransport,
  type SyncTransportRequest,
  type SyncTransportResult,
} from '../src/index';

function createDeferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const okResult: SyncTransportResult = {
  status: 200,
  unchanged: false,
  cancelled: false,
  hash: 'hash',
  etag: '',
  body: '',
  durationMs: 1,
};

beforeEach(() => {
  clearMemorySyncStores();
});

describe('@hanskristoffer/nitro-sync', () => {
  test('hydrates synchronously from KV across cold restarts without network wait', async () => {
    let fetchCalls = 0;
    const store = createSyncKVStore('test.hydration');
    const transport: SyncTransport = {
      async fetchIfChanged(): Promise<SyncTransportResult> {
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

    clock += 20_000;
    await engine.refresh('catalog', undefined, { priority: 'low' });

    expect(seenRequests).toHaveLength(2);
    expect(seenRequests[1]!.knownHash).toBe('hash-v1');
    expect(seenRequests[1]!.knownEtag).toBe('"e1"');
    expect(parseCount).toBe(1);
    expect(updatedCount).toBe(1);
    expect(notifyCount).toBe(0);

    unsub();
    engine.destroy();
  });

  test('1-hop handoff promotes matching in-flight prefetch instead of cancelling destination needs', async () => {
    const requestedUrls: string[] = [];
    const cancelledIds: string[] = [];
    const reqByUrl = new Map<
      string,
      { id: string; deferred: ReturnType<typeof createDeferred<SyncTransportResult>> }
    >();

    const transport: SyncTransport = {
      fetchIfChanged(req) {
        requestedUrls.push(req.url);
        const deferred = createDeferred<SyncTransportResult>();
        reqByUrl.set(req.url, { id: req.requestId, deferred });
        return deferred.promise;
      },
      cancel(id) {
        cancelledIds.push(id);
        for (const [url, item] of reqByUrl) {
          if (item.id === id) {
            item.deferred.resolve({
              status: 0,
              unchanged: false,
              cancelled: true,
              hash: '',
              etag: '',
              body: '',
              durationMs: 1,
            });
            reqByUrl.delete(url);
          }
        }
      },
      cancelGroup() {},
    };

    interface Ctx {
      tillMode: 'sell' | 'collect';
    }

    const engine = createSyncEngine({
      id: 'test.handoff',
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
      },
      screens: {
        lock: {
          needs: (_, r) => [r('profiles')],
          next: (_, r) => [r('catalog')],
        },
        sell: {
          needs: (_, r) => [r('catalog')],
        },
        checkout: {
          pauseAllReads: true,
        },
      },
    });

    // Lock starts both profiles and 1-hop catalog.
    engine.setScreen('lock', { tillMode: 'sell' });
    expect(requestedUrls).toEqual([
      'https://api.example.com/v1/profiles',
      'https://api.example.com/v1/catalog',
    ]);
    const profilesId = reqByUrl.get('https://api.example.com/v1/profiles')!.id;
    const catalogReq = reqByUrl.get('https://api.example.com/v1/catalog')!;

    // Navigating lock -> sell while both are in flight:
    // profiles is cancelled, catalog is PROMOTED (kept warm, NOT cancelled or duplicated).
    engine.setScreen('sell', { tillMode: 'sell' });
    expect(cancelledIds).toEqual([profilesId]);
    expect(requestedUrls).toHaveLength(2);

    catalogReq.deferred.resolve({
      status: 200,
      unchanged: false,
      cancelled: false,
      hash: 'h-cat',
      etag: '',
      body: JSON.stringify(['Blood Orange Pie']),
      durationMs: 8,
    });
    await Bun.sleep(5);
    expect(engine.get('catalog').data).toEqual(['Blood Orange Pie']);
    expect(engine.getStatus().activeRequests).toBe(0);

    engine.destroy();
  });

  test('recovers cleanly from synchronous throw in def.request without stranding inFlight', async () => {
    let shouldThrow = true;
    const transport: SyncTransport = {
      async fetchIfChanged(): Promise<SyncTransportResult> {
        return {
          status: 200,
          unchanged: false,
          cancelled: false,
          hash: 'h-ok',
          etag: '',
          body: JSON.stringify({ ok: true }),
          durationMs: 3,
        };
      },
      cancel() {},
      cancelGroup() {},
    };

    const engine = createSyncEngine({
      id: 'test.sync-throw',
      transport,
      resources: {
        authed: defineResource<{ ok: boolean }>({
          key: () => 'authed',
          minIntervalMs: 60_000,
          request: () => {
            if (shouldThrow) throw new Error('missing auth token');
            return { url: 'https://api.example.com/v1/authed' };
          },
        }),
      },
    });

    await engine.refresh('authed', undefined);
    expect(engine.get('authed').meta.error?.message).toBe('missing auth token');
    expect(engine.getStatus().activeRequests).toBe(0);

    shouldThrow = false;
    await engine.refresh('authed', undefined);
    expect(engine.get('authed').data).toEqual({ ok: true });
    expect(engine.get('authed').meta.error).toBeNull();
    expect(engine.getStatus().activeRequests).toBe(0);

    engine.destroy();
  });

  test('clearSession cancels in-flight fetches so User A data cannot write back after sign-out', async () => {
    const userAFlight = createDeferred<SyncTransportResult>();
    const cancelledIds: string[] = [];

    const transport: SyncTransport = {
      fetchIfChanged(req) {
        return userAFlight.promise;
      },
      cancel(id) {
        cancelledIds.push(id);
      },
      cancelGroup() {},
    };

    const engine = createSyncEngine({
      id: 'test.clear-race',
      transport,
      resources: {
        profile: defineResource<{ user: string }>({
          key: () => 'profile',
          minIntervalMs: 60_000,
          partition: 'session',
          request: () => ({ url: 'https://api.example.com/v1/profile' }),
        }),
      },
    });

    const inflightPromise = engine.refresh('profile', undefined);
    expect(engine.getStatus().activeRequests).toBe(1);

    // User A signs out while fetch is still in flight.
    engine.clearSession();
    expect(cancelledIds).toHaveLength(1);
    expect(engine.getStatus().activeRequests).toBe(0);

    // Even if transport resolves late with User A's body, fetchSeq blocks commit.
    userAFlight.resolve({
      status: 200,
      unchanged: false,
      cancelled: false,
      hash: 'h-user-a',
      etag: '',
      body: JSON.stringify({ user: 'user-a-secret' }),
      durationMs: 10,
    });
    await inflightPromise;
    expect(engine.get('profile').data).toBeUndefined();

    engine.destroy();
  });

  test('enforces maxBackgroundConcurrency, deduplicates in-flight/queued, and resolves queued promises on pause/destroy', async () => {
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
      screens: {
        checkout: { pauseAllReads: true },
      },
    });

    const p1 = engine.refresh('cat', { id: 'a' }, { priority: 'low' });
    const p1Dup = engine.refresh('cat', { id: 'a' }, { priority: 'low' });
    const p2 = engine.refresh('cat', { id: 'b' }, { priority: 'low' });
    const p3 = engine.refresh('cat', { id: 'c' }, { priority: 'low' });
    const p3Dup = engine.refresh('cat', { id: 'c' }, { priority: 'low' });
    const p4 = engine.refresh('cat', { id: 'd' }, { priority: 'low' });

    expect(peakActive).toBe(2);
    expect(totalStarts).toBe(2);

    // Entering pauseAllReads drains queued p3/p3Dup/p4 without hanging their Promises.
    engine.setScreen('checkout', undefined);
    await Promise.all([p3, p3Dup, p4]);
    expect(engine.getStatus().queuedRequests).toBe(0);

    // Finish active a & b.
    for (const d of deferreds.splice(0)) {
      d.resolve({
        status: 200,
        unchanged: false,
        cancelled: false,
        hash: `h-${totalStarts}`,
        etag: '',
        body: JSON.stringify({ id: 'ok' }),
        durationMs: 2,
      });
    }
    await Promise.all([p1, p1Dup, p2]);
    expect(peakActive).toBe(2);
    expect(totalStarts).toBe(2);

    engine.destroy();
  });

  test('optimistic overlay uses monotonic fetchSeq (safe at same ms) and object identity on replacement', async () => {
    const clock = 10_000; // intentionally frozen at identical ms!
    const poll1 = createDeferred<SyncTransportResult>();
    const poll2 = createDeferred<SyncTransportResult>();
    let call = 0;

    const transport: SyncTransport = {
      fetchIfChanged() {
        call += 1;
        return call === 1 ? poll1.promise : poll2.promise;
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
          minIntervalMs: 0,
          request: () => ({ url: 'https://api.example.com/statuses' }),
        }),
      },
    });

    engine.setData('statuses', undefined, { child1: 'not_collected' });

    // Poll #1 starts at t=10_000 BEFORE overlay.
    const p1 = engine.refresh('statuses', undefined, { priority: 'low' });

    // Apply overlay #1, then replace with overlay #2 under the same overlayId.
    const release1 = engine.applyOverlay('statuses', undefined, 'collect:child1', (prev) => ({
      ...(prev ?? {}),
      child1: 'pending',
    }));
    const release2 = engine.applyOverlay('statuses', undefined, 'collect:child1', (prev) => ({
      ...(prev ?? {}),
      child1: 'collected',
    }));

    // Calling old release1() must NOT remove replacement overlay #2!
    release1();
    expect(engine.get('statuses').data).toEqual({ child1: 'collected' });
    expect(engine.get('statuses').meta.overlayCount).toBe(1);

    // Release overlay #2 waiting for a fetch started STRICTLY AFTER poll #1 (even at same ms!).
    release2({ waitForNextSync: true });

    poll1.resolve({
      status: 200,
      unchanged: false,
      cancelled: false,
      hash: 'h-stale',
      etag: '',
      body: JSON.stringify({ child1: 'not_collected' }),
      durationMs: 20,
    });
    await p1;
    expect(engine.get('statuses').data).toEqual({ child1: 'collected' });
    expect(engine.get('statuses').meta.overlayCount).toBe(1);

    // Fresh poll #2 (higher fetchSeq) confirms -> overlay drops cleanly.
    const p2 = engine.refresh('statuses', undefined, { priority: 'low' });
    poll2.resolve({
      status: 200,
      unchanged: false,
      cancelled: false,
      hash: 'h-fresh',
      etag: '',
      body: JSON.stringify({ child1: 'collected' }),
      durationMs: 10,
    });
    await p2;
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

    clock += 10_000;
    await Bun.sleep(50);
    const pausedCalls = pollCalls;
    expect(engine.getStatus().isPausedForIdle).toBe(true);

    await Bun.sleep(60);
    expect(pollCalls).toBe(pausedCalls);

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

  test('createFetchTransport supports 304 ETag, SHA-256 skip, CRLF rejection, error status, and cancelGroup', async () => {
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

    const r2 = await transport.fetchIfChanged({
      requestId: 'r2',
      group: 'g1',
      url: 'https://api.example.com/catalog',
      knownHash: r1.hash,
    });
    expect(r2.unchanged).toBe(true);
    expect(r2.body).toBe('');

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

    await expect(
      transport.fetchIfChanged({
        requestId: 'r-bad',
        group: 'g1',
        url: 'https://api.example.com/catalog',
        headers: { 'X-Bad': 'foo\r\nInjected: bar' },
      }),
    ).rejects.toThrow(/Invalid sync HTTP header/);

    const slowPromise = transport.fetchIfChanged({
      requestId: 'r5',
      group: 'screen:collect',
      url: 'https://api.example.com/slow',
    });
    transport.cancelGroup('screen:collect');
    const r5 = await slowPromise;
    expect(r5.cancelled).toBe(true);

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
    expect(snap.data).toBe('cached-ok');
    expect(snap.meta.error).toBeInstanceOf(SyncHttpError);
    expect((snap.meta.error as SyncHttpError).status).toBe(401);

    // Caller abort signal rejects when throwOnCancel is true.
    const abortCtrl = new AbortController();
    const abortPromise = errEngine.refresh('failing', undefined, {
      force: true,
      signal: abortCtrl.signal,
      throwOnCancel: true,
    });
    abortCtrl.abort();
    await expect(abortPromise).rejects.toBeInstanceOf(SyncCancelledError);

    errEngine.destroy();
  });

  test('data saved while the clock was wrong counts as stale once it is corrected', async () => {
    let clock = Date.UTC(2030, 0, 1);
    let fetches = 0;
    const engine = createSyncEngine({
      id: 'test.clock',
      now: () => clock,
      transport: {
        fetchIfChanged: async () => ({ ...okResult, hash: `h${++fetches}`, body: '1' }),
        cancel() {},
        cancelGroup() {},
      },
      resources: {
        menu: defineResource<number>({
          key: () => 'menu',
          minIntervalMs: 60_000,
          request: () => ({ url: 'https://api.example.com/menu' }),
        }),
      },
    });

    await engine.refresh('menu', undefined);
    clock = Date.UTC(2026, 11, 22);
    expect(engine.isStale('menu')).toBe(true);
    await engine.refresh('menu', undefined);
    await engine.refresh('menu', undefined, { priority: 'low' });
    expect(fetches).toBe(2);
    expect(engine.isStale('menu')).toBe(false);
  });

  test('setData wins over a response that was already on its way', async () => {
    const responses: Array<ReturnType<typeof createDeferred<SyncTransportResult>>> = [];
    const custom: Array<ReturnType<typeof createDeferred<string>>> = [];
    const errors: string[] = [];
    const engine = createSyncEngine({
      id: 'test.superseded',
      onError: (error) => errors.push(error.message),
      transport: {
        fetchIfChanged: () => {
          const response = createDeferred<SyncTransportResult>();
          responses.push(response);
          return response.promise;
        },
        cancel() {},
        cancelGroup() {},
      },
      resources: {
        http: defineResource<string>({
          key: () => 'http',
          minIntervalMs: 0,
          request: () => ({ url: 'https://api.example.com/order' }),
        }),
        custom: defineResource<string>({
          key: () => 'custom',
          minIntervalMs: 0,
          fetch: () => {
            const response = createDeferred<string>();
            custom.push(response);
            return response.promise;
          },
        }),
      },
    });
    const refresh = (name: 'http' | 'custom') =>
      engine.refresh(name, undefined, { throwOnCancel: true, force: true });

    const answers: Array<['http' | 'custom', () => void]> = [
      ['http', () => responses.at(-1)!.resolve({ ...okResult, body: '"OPEN"' })],
      ['http', () => responses.at(-1)!.resolve({ ...okResult, cancelled: true })],
      ['http', () => responses.at(-1)!.reject(new Error('timed out'))],
      ['custom', () => custom.at(-1)!.resolve('OPEN')],
      ['custom', () => custom.at(-1)!.reject(new Error('aborted'))],
    ];
    for (const [name, answer] of answers) {
      const refreshed = refresh(name);
      engine.setData(name, undefined, 'PAID');
      answer();
      await refreshed;
      expect(engine.get(name)).toMatchObject({ data: 'PAID', meta: { isSyncing: false, error: null } });
    }
    expect(errors).toEqual([]);

    // An overlay that waits for the next sync stays, because the dropped response confirmed nothing.
    const pay = () => engine.applyOverlay('http', undefined, 'pay', () => 'PAID')({ waitForNextSync: true });
    pay();
    const dropped = refresh('http');
    engine.setData('http', undefined, 'OPEN');
    responses.at(-1)!.resolve({ ...okResult, body: '"OPEN"' });
    await dropped;
    expect(engine.get('http').data).toBe('PAID');

    // The engine asks again by itself, or the overlay would cover every later push.
    responses.at(-1)!.resolve({ ...okResult, body: '"REFUNDED"' });
    await engine.refresh('http', undefined);
    expect(engine.get('http')).toMatchObject({ data: 'REFUNDED', meta: { overlayCount: 0 } });

    // It asks only once. When pushes keep overtaking the answers, the pushes win.
    pay();
    const before = responses.length;
    const overtaken = refresh('http');
    for (const pushed of ['SENT', 'DELIVERED', 'RETURNED']) {
      engine.setData('http', undefined, pushed);
      for (const response of responses) response.resolve({ ...okResult, body: '"OLD"' });
      await overtaken;
      await Bun.sleep(0);
    }
    expect(responses.length).toBe(before + 2);
    expect(engine.get('http')).toMatchObject({ data: 'RETURNED', meta: { overlayCount: 0 } });

    // And a normal request works as before.
    const count = responses.length;
    const refreshed = refresh('http');
    expect(responses.length).toBe(count + 1);
    responses.at(-1)!.resolve({ ...okResult, body: '"OPEN"' });
    await refreshed;
    expect(engine.get('http').data).toBe('OPEN');
  });

  test('an unchanged poll saves its time without writing the payload again', async () => {
    let clock = 1_000;
    let answer: Partial<SyncTransportResult> = { hash: 'h1', etag: 'e1', body: '"payload one"' };
    const backing = createSyncKVStore('test.touch');
    const written: string[] = [];
    const store = {
      ...backing,
      set: (key: string, value: string) => {
        written.push(value);
        backing.set(key, value);
      },
    };
    const boot = () =>
      createSyncEngine({
        id: 'test.touch',
        store,
        now: () => clock,
        transport: {
          fetchIfChanged: async () => ({ ...okResult, ...answer }),
          cancel() {},
          cancelGroup() {},
        },
        resources: {
          catalog: defineResource<string>({
            key: () => 'catalog',
            minIntervalMs: 0,
            request: () => ({ url: 'https://api.example.com/catalog' }),
          }),
        },
      });

    const engine = boot();
    await engine.refresh('catalog', undefined);
    written.length = 0;
    clock = 2_000;
    answer = { status: 304, unchanged: true, hash: 'h1', etag: 'e2' };
    await engine.refresh('catalog', undefined, { priority: 'low' });
    expect(written.join()).not.toContain('payload one');

    const restarted = boot();
    expect(restarted.get('catalog')).toMatchObject({
      data: 'payload one',
      meta: { updatedAt: 2_000, hash: 'h1', etag: 'e2' },
    });

    // The saved time belongs to that payload only, and goes away with it.
    clock = 3_000;
    answer = { hash: 'h2', etag: 'e3', body: '"payload two"' };
    await restarted.refresh('catalog', undefined);
    expect(boot().get('catalog').meta).toMatchObject({ updatedAt: 3_000, hash: 'h2', etag: 'e3' });
    restarted.clearSession();
    expect(backing.getAllKeys()).toEqual([]);
  });

  test('supports POST requests with JSON body, async request builders, and SHA-256 unchanged skip', async () => {
    const calls: Array<{ url: string; method?: string; body?: string; auth?: string }> = [];
    const transport = createFetchTransport(async (url, init) => {
      calls.push({
        url,
        method: init?.method,
        body: init?.body,
        auth: init?.headers?.authorization,
      });
      return {
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify({ items: ['Chicken', 'Risotto'] }),
      };
    });

    let parseCount = 0;
    const engine = createSyncEngine({
      id: 'test.post.sync',
      transport,
      resources: {
        catalog: defineResource<{ items: string[] }, { date: string }>({
          key: (p) => `catalog:${p.date}`,
          minIntervalMs: 0,
          request: async (p) => ({
            url: 'https://api.example.com/internal/catalog/load',
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: 'Bearer fresh-token',
            },
            body: JSON.stringify({ date: p.date }),
          }),
          parse: (raw) => {
            parseCount += 1;
            return JSON.parse(raw) as { items: string[] };
          },
        }),
      },
    });

    await engine.refresh('catalog', { date: '2026-12-29' });
    expect(calls).toEqual([
      {
        url: 'https://api.example.com/internal/catalog/load',
        method: 'POST',
        body: '{"date":"2026-12-29"}',
        auth: 'Bearer fresh-token',
      },
    ]);
    const firstState = engine.get('catalog', { date: '2026-12-29' });
    expect(firstState.data).toEqual({ items: ['Chicken', 'Risotto'] });
    expect(firstState.meta.hash.length).toBeGreaterThan(0);
    expect(parseCount).toBe(1);

    // Background repeat POST with identical response bytes skips re-parsing and notifications via SHA-256 match.
    const revBefore = firstState.meta.revision;
    await engine.refresh('catalog', { date: '2026-12-29' }, { force: true, priority: 'low' });
    expect(parseCount).toBe(1);
    expect(engine.get('catalog', { date: '2026-12-29' }).meta.revision).toBe(revBefore);

    // Rejects unsupported HTTP methods.
    await expect(
      transport.fetchIfChanged({
        requestId: 'bad-method',
        group: 'g',
        url: 'https://api.example.com/item',
        method: 'DELETE' as 'GET',
      }),
    ).rejects.toThrow(/only supports GET and POST/);
  });

  test('deterministicJitterFactor spreads distinct device IDs evenly within [-1, 1]', () => {
    const a = deterministicJitterFactor('till-001', 'collect');
    const b = deterministicJitterFactor('till-002', 'collect');
    expect(a).toBe(deterministicJitterFactor('till-001', 'collect'));
    expect(a).not.toBe(b);
    expect(a).toBeGreaterThanOrEqual(-1);
    expect(a).toBeLessThanOrEqual(1);
  });

  test('Rolldown Hermes bundle does not emit dead `typeof require` guards', async () => {
    const pkgRoot = resolve(import.meta.dir, '..');
    const bundle = await rolldown({
      input: join(pkgRoot, 'src/index.ts'),
      external: ['nitro-mmkv', '#nitro/HanzioSync'],
    });
    const { output } = await bundle.generate({ format: 'iife', name: 'NitroSyncBundle' });
    const code = output[0]!.code;
    await bundle.close();
    expect(code).not.toContain('typeof require');
  });

  test('entrypoints typecheck cleanly under a DOM-less Hermes tsconfig with exactOptionalPropertyTypes', () => {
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
              exactOptionalPropertyTypes: true,
              noEmit: true,
              skipLibCheck: true,
              paths: {
                '#nitro/*': [join(pkgRoot, 'nitrogen/generated/shared/javascript/*.cjs')],
              },
            },
            files: [join(pkgRoot, 'src/index.ts'), join(pkgRoot, 'src/tanstack.ts')],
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
