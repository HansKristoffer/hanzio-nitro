import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { createDeepLinkListener, parseDeepLink } from './deeplink';
import { clearMemoryKVStores } from './kv';
import { abortAfter, fetchWithTimeout } from './network';
import { createOfflineQueue } from './queue';

afterEach(() => {
  clearMemoryKVStores();
});

describe('@hanskristoffer/nitro-kit/network', () => {
  test('abortAfter triggers on deadline and respects caller abort', async () => {
    const deadline = abortAfter(undefined, 15);
    expect(deadline.signal.aborted).toBe(false);
    await new Promise((r) => setTimeout(r, 35));
    expect(deadline.signal.aborted).toBe(true);
    deadline.clear();

    const caller = new AbortController();
    const linked = abortAfter(caller.signal, 5_000);
    expect(linked.signal.aborted).toBe(false);
    caller.abort();
    expect(linked.signal.aborted).toBe(true);
    linked.clear();
  });

  test('fetchWithTimeout covers a body that stalls after the headers', async () => {
    const server = Bun.serve({
      port: 0,
      fetch: () =>
        new Response(
          new ReadableStream({
            start: (stream) => stream.enqueue(new TextEncoder().encode('{"half":')),
          }),
        ),
    });
    const url = `http://127.0.0.1:${server.port}`;

    try {
      const timedOut = await fetchWithTimeout(url, { timeoutMs: 60 });
      expect(timedOut.ok).toBe(true);
      await expect(timedOut.json()).rejects.toMatchObject({ name: 'AbortError' });

      const caller = new AbortController();
      const cancelled = await fetchWithTimeout(url, { timeoutMs: 30_000, signal: caller.signal });
      setTimeout(() => caller.abort(), 20);
      await expect(cancelled.json()).rejects.toMatchObject({ name: 'AbortError' });
    } finally {
      server.stop(true);
    }
  });
});

describe('@hanskristoffer/nitro-kit/queue', () => {
  test('persists items across restarts, retries failures, and drops past maxAttempts', async () => {
    const processed: string[] = [];
    const dropped: string[] = [];
    let failNext = true;

    const q1 = createOfflineQueue<{ name: string }>({
      id: 'sync.writes',
      maxAttempts: 2,
      process: async (item) => {
        if (failNext) {
          failNext = false;
          throw new Error('offline');
        }
        processed.push(item.payload.name);
      },
      onDrop: (_err, item) => dropped.push(item.payload.name),
    });

    q1.enqueue({ name: 'first' });
    q1.enqueue({ name: 'second' });
    expect(q1.size()).toBe(2);

    const firstFlush = await q1.flush();
    expect(firstFlush).toEqual({ processed: 0, dropped: 0, remaining: 2 });
    expect(q1.list()[0]?.attempts).toBe(1);

    // Simulate app restart reading from the same persisted KV store id
    const q2 = createOfflineQueue<{ name: string }>({
      id: 'sync.writes',
      maxAttempts: 2,
      process: async (item) => {
        if (item.payload.name === 'second') throw new Error('bad payload');
        processed.push(item.payload.name);
      },
      onDrop: (_err, item) => dropped.push(item.payload.name),
    });

    expect(q2.size()).toBe(2);
    const secondFlush = await q2.flush();
    expect(secondFlush).toEqual({ processed: 1, dropped: 0, remaining: 1 });
    expect(processed).toEqual(['first']);

    // Second failure on 'second' hits maxAttempts = 2 and drops cleanly
    const thirdFlush = await q2.flush();
    expect(thirdFlush).toEqual({ processed: 0, dropped: 1, remaining: 0 });
    expect(dropped).toEqual(['second']);
  });

  test('clear() during a send keeps later writes and never brings the cleared item back', async () => {
    for (const outcome of ['sent', 'failed'] as const) {
      const sent: string[] = [];
      let finish: (() => void) | undefined;
      const q = createOfflineQueue<string>({
        id: `clear.${outcome}`,
        process: async (item) => {
          if (item.payload === 'user A') {
            await new Promise<void>((resolve) => {
              finish = resolve;
            });
            if (outcome === 'failed') throw new Error('offline');
          }
          sent.push(item.payload);
        },
      });

      q.enqueue('user A');
      const flushing = q.flush();
      q.clear();
      q.enqueue('user B');
      finish?.();
      await flushing;

      expect(sent).toEqual(outcome === 'sent' ? ['user A', 'user B'] : ['user B']);
      expect(q.size()).toBe(0);
    }
  });

  test('a throwing listener does not resend or lose writes', async () => {
    const sent: string[] = [];
    const seen: number[] = [];
    const consoleError = spyOn(console, 'error').mockImplementation(() => {});
    const q = createOfflineQueue<string>({
      id: 'throwing.listener',
      process: async (item) => {
        sent.push(item.payload);
      },
    });
    q.subscribe(() => {
      throw new Error('render failed');
    });
    q.subscribe((items) => seen.push(items.length));

    try {
      q.enqueue('one');
      q.enqueue('two');
      expect(await q.flush()).toEqual({ processed: 2, dropped: 0, remaining: 0 });
    } finally {
      consoleError.mockRestore();
    }

    expect(sent).toEqual(['one', 'two']);
    expect(seen).toEqual([1, 2, 1, 0]);
  });

  test('attachAppState auto-flushes when returning to active', async () => {
    let emitState: ((s: 'active' | 'background') => void) | undefined;
    const ran: string[] = [];

    const q = createOfflineQueue<string>({
      id: 'fg.queue',
      process: async (item) => {
        ran.push(item.payload);
      },
    });

    const detach = q.attachAppState((listener) => {
      emitState = listener;
      return () => {
        emitState = undefined;
      };
    });

    q.enqueue('check-in');
    emitState?.('background');
    await Promise.resolve();
    expect(ran).toEqual([]);

    emitState?.('active');
    await new Promise((r) => setTimeout(r, 10));
    expect(ran).toEqual(['check-in']);
    detach();
  });

  test('attachNetworkPath auto-flushes when connectivity comes back online', async () => {
    let emitPath: ((p: { status: string }) => void) | undefined;
    const ran: string[] = [];

    const q = createOfflineQueue<string>({
      id: 'net.queue',
      process: async (item) => {
        ran.push(item.payload);
      },
    });

    const detach = q.attachNetworkPath((listener) => {
      emitPath = listener;
      return () => {
        emitPath = undefined;
      };
    });

    q.enqueue('fault-report');
    emitPath?.({ status: 'offline' });
    await Promise.resolve();
    expect(ran).toEqual([]);

    emitPath?.({ status: 'online' });
    await new Promise((r) => setTimeout(r, 10));
    expect(ran).toEqual(['fault-report']);
    detach();
  });
});

describe('@hanskristoffer/nitro-kit/deeplink', () => {
  test('normalizes custom-scheme URLs and Universal Links', () => {
    const custom = parseDeepLink('lasauna://checkout/success?orderId=99', {
      schemes: ['lasauna', 'https'],
      hosts: ['lasauna.dk'],
    });
    expect(custom).toEqual({
      raw: 'lasauna://checkout/success?orderId=99',
      scheme: 'lasauna',
      host: 'checkout',
      path: '/checkout/success',
      params: { orderId: '99' },
    });

    const universal = parseDeepLink('https://lasauna.dk/book/nordhavn/?slot=12', {
      schemes: ['lasauna', 'https'],
      hosts: ['lasauna.dk'],
    });
    expect(universal?.path).toBe('/book/nordhavn');
    expect(universal?.params).toEqual({ slot: '12' });

    expect(
      parseDeepLink('https://evil.example/book', {
        schemes: ['https'],
        hosts: ['lasauna.dk'],
      }),
    ).toBeNull();
  });

  test('handles cold-start initial URL and deduplicates immediate warm replay', () => {
    let emitUrl: ((u: string) => void) | undefined;
    const seen: string[] = [];

    const stop = createDeepLinkListener({
      getInitialUrl: () => 'myapp://session/42',
      subscribeIncomingUrl: (listener) => {
        emitUrl = listener;
        return () => {
          emitUrl = undefined;
        };
      },
      schemes: ['myapp'],
      onLink: (link) => seen.push(link.path),
    });

    // Immediate duplicate replay from iOS SceneDelegate should be suppressed
    emitUrl?.('myapp://session/42');
    emitUrl?.('myapp://session/43');

    expect(seen).toEqual(['/session/42', '/session/43']);
    stop();
    expect(emitUrl).toBeUndefined();
  });
});
