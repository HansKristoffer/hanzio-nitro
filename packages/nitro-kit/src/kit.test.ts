import { afterEach, describe, expect, test } from 'bun:test';
import {
  createNitroCookiePlugin,
  formatCookieHeader,
  mergeSetCookie,
  parseSetCookie,
  stripSecureCookiePrefix,
} from './auth';
import { orpcHermesPlugin, rewriteOrpcRestDestructuring } from './bundler';
import {
  Accordion,
  clearMemoryKVStores,
  cn,
  computePressScale,
  computeScrollEdgeOpacities,
  createKVStore,
  DEFAULT_PRESS_SCALE,
  Dialog,
  getOtpSlots,
  imageCacheKey,
  isNitroRuntimeAvailable,
  OtpInput,
  sanitizeOtpValue,
  Skeleton,
  SkeletonGroup,
  Tabs,
  toggleAccordionValue,
} from './index';
import { createKVPersister, createMMKVPersister } from './query';
import {
  backdropOpacityForDrag,
  rubberBandOffset,
  sheetDismissDuration,
  shouldDismissSheet,
  shouldDragSheet,
} from './sheet';

afterEach(() => {
  clearMemoryKVStores();
});

describe('@hanskristoffer/nitro-kit core', () => {
  test('cn filters falsy entries', () => {
    expect(cn('a', false, null, undefined, 'b')).toBe('a b');
  });

  test('isNitroRuntimeAvailable is false in Bun tests', () => {
    expect(isNitroRuntimeAvailable()).toBe(false);
  });

  test('imageCacheKey ignores presigned signatures and keeps every other parameter', () => {
    const photo = 'https://cdn.example.com/a.jpg';
    expect(imageCacheKey(photo)).toBe(photo);
    expect(imageCacheKey(`${photo}?X-Amz-Date=1&X-Amz-Expires=60&X-Amz-Signature=123`)).toBe(photo);
    expect(imageCacheKey(`${photo}?X-Goog-Credential=c&X-Goog-Signature=123`)).toBe(photo);
    expect(imageCacheKey(`${photo}?AWSAccessKeyId=k&Expires=60&Signature=123`)).toBe(photo);
    expect(imageCacheKey(`${photo}?Policy=p&Signature=123&Key-Pair-Id=k`)).toBe(photo);

    expect(imageCacheKey(`${photo}?w=200&X-Amz-Signature=123&v=2`)).toBe(`${photo}?w=200&v=2`);
    for (const url of ['https://api.example.com/avatar?user=1', `${photo}?expires=never`]) {
      expect(imageCacheKey(url)).toBe(url);
    }
  });

  test('createKVStore isolates namespaces and supports getAllKeys in memory fallback', () => {
    const a = createKVStore('store-a');
    const b = createKVStore('store-b');
    a.set('k', '1');
    a.set('m', '2');
    expect(a.getString('k')).toBe('1');
    expect(a.getAllKeys().sort()).toEqual(['k', 'm']);
    expect(b.getString('k')).toBeUndefined();
    expect(b.getAllKeys()).toEqual([]);
    a.remove('k');
    expect(a.getString('k')).toBeUndefined();
    expect(a.getAllKeys()).toEqual(['m']);
  });
  test('computePressScale normalizes press depth by width and clamps small targets', () => {
    expect(computePressScale(DEFAULT_PRESS_SCALE, 300)).toBeCloseTo(0.985, 5);
    // Narrower buttons scale more than wide cards so optical depression stays consistent.
    const smallBtn = computePressScale(DEFAULT_PRESS_SCALE, 44);
    const wideCard = computePressScale(DEFAULT_PRESS_SCALE, 380);
    expect(smallBtn).toBeLessThan(wideCard);
    expect(smallBtn).toBeGreaterThanOrEqual(0.9);
    expect(wideCard).toBeLessThan(1);
    // Clamped floor protects tiny icons from shrinking too aggressively.
    expect(computePressScale(DEFAULT_PRESS_SCALE, 16)).toBe(0.9);
    // ignoreCoefficient returns the raw base scale.
    expect(computePressScale(0.96, 44, true)).toBeCloseTo(0.96, 5);
    expect(computePressScale(1, 100)).toBe(1);
  });

  test('computeScrollEdgeOpacities handles auto, explicit visibility, no-overflow, and inverted lists', () => {
    // At top of a scrollable list: start hidden, end visible.
    expect(
      computeScrollEdgeOpacities({ offset: 0, contentSize: 600, containerSize: 300, threshold: 24 }),
    ).toEqual({ start: 0, end: 1 });
    // Halfway through fade threshold.
    expect(
      computeScrollEdgeOpacities({ offset: 12, contentSize: 600, containerSize: 300, threshold: 24 }),
    ).toEqual({ start: 0.5, end: 1 });
    // At bottom of scrollable list: start visible, end hidden.
    expect(
      computeScrollEdgeOpacities({ offset: 300, contentSize: 600, containerSize: 300, threshold: 24 }),
    ).toEqual({ start: 1, end: 0 });
    // Content fits container: both edges hidden.
    expect(
      computeScrollEdgeOpacities({ offset: 0, contentSize: 200, containerSize: 300, threshold: 24 }),
    ).toEqual({ start: 0, end: 0 });
    // Inverted list swaps start and end.
    expect(
      computeScrollEdgeOpacities({
        offset: 0,
        contentSize: 600,
        containerSize: 300,
        threshold: 24,
        inverted: true,
      }),
    ).toEqual({ start: 1, end: 0 });
    // Explicit visibility modes.
    expect(computeScrollEdgeOpacities({ offset: 0, visibility: 'both' })).toEqual({ start: 1, end: 1 });
    expect(computeScrollEdgeOpacities({ offset: 100, visibility: 'none' })).toEqual({ start: 0, end: 0 });
    expect(computeScrollEdgeOpacities({ offset: 0, visibility: 'start' })).toEqual({ start: 1, end: 0 });
    expect(computeScrollEdgeOpacities({ offset: 0, visibility: 'end' })).toEqual({ start: 0, end: 1 });
  });

  test('new UI primitives are Bun-test safe outside Nitro runtime', () => {
    expect(Dialog({ open: false, onClose: () => {}, children: null })).toBeNull();
    expect(Dialog({ open: true, onClose: () => {}, children: null })).toBeNull();
    expect(typeof OtpInput).toBe('function');
    expect(typeof Skeleton).toBe('function');
    expect(typeof SkeletonGroup).toBe('function');
    expect(typeof Tabs).toBe('function');
    expect(typeof Tabs.List).toBe('function');
    expect(typeof Tabs.Trigger).toBe('function');
    expect(typeof Tabs.Indicator).toBe('function');
    expect(typeof Tabs.Content).toBe('function');
    expect(typeof Accordion).toBe('function');
    expect(typeof Accordion.Item).toBe('function');
    expect(typeof Accordion.Trigger).toBe('function');
    expect(typeof Accordion.Content).toBe('function');
  });

  test('sanitizeOtpValue and getOtpSlots handle pastes, filtering, and active caret state', () => {
    expect(sanitizeOtpValue('12-34 5678', 6)).toBe('123456');
    expect(sanitizeOtpValue('ab12CD!', 4, 'alphanumeric')).toBe('ab12');
    expect(sanitizeOtpValue('A1B2C3', 4, /[A-Z]/)).toBe('ABC');

    const slots = getOtpSlots('42', 4, true);
    expect(slots).toEqual([
      { index: 0, char: '4', isActive: false, isFilled: true, hasFakeCaret: false },
      { index: 1, char: '2', isActive: false, isFilled: true, hasFakeCaret: false },
      { index: 2, char: '', isActive: true, isFilled: false, hasFakeCaret: true },
      { index: 3, char: '', isActive: false, isFilled: false, hasFakeCaret: false },
    ]);

    // When full and focused, last slot is active with no fake caret.
    const full = getOtpSlots('4291', 4, true);
    expect(full[3]).toEqual({
      index: 3,
      char: '1',
      isActive: true,
      isFilled: true,
      hasFakeCaret: false,
    });

    // When unfocused, no slot is active.
    expect(getOtpSlots('42', 4, false).every((s) => !s.isActive && !s.hasFakeCaret)).toBe(true);
  });

  test('toggleAccordionValue handles single, multiple, and non-collapsible modes', () => {
    expect(toggleAccordionValue([], 'a', 'single', true)).toEqual(['a']);
    expect(toggleAccordionValue(['a'], 'b', 'single', true)).toEqual(['b']);
    expect(toggleAccordionValue(['a'], 'a', 'single', true)).toEqual([]);
    expect(toggleAccordionValue(['a'], 'a', 'single', false)).toEqual(['a']);

    expect(toggleAccordionValue(['a'], 'b', 'multiple', true)).toEqual(['a', 'b']);
    expect(toggleAccordionValue(['a', 'b'], 'a', 'multiple', true)).toEqual(['b']);
    expect(toggleAccordionValue(['a'], 'a', 'multiple', false)).toEqual(['a']);
  });
});

describe('@hanskristoffer/nitro-kit/sheet physics', () => {
  test('tracks downward 1:1 and applies upward rubber-band cap', () => {
    expect(rubberBandOffset(0)).toBe(0);
    expect(rubberBandOffset(64)).toBe(64);
    expect(rubberBandOffset(-100)).toBeLessThan(0);
    expect(rubberBandOffset(-100)).toBeGreaterThan(-48);
    expect(rubberBandOffset(-10_000)).toBe(-48);
  });

  test('fades backdrop smoothly and stays within [0.08, 1]', () => {
    expect(backdropOpacityForDrag(-20, 400)).toBe(1);
    expect(backdropOpacityForDrag(0, 400)).toBe(1);
    const mid = backdropOpacityForDrag(200, 400);
    expect(mid).toBeGreaterThan(0.5);
    expect(mid).toBeLessThan(0.6);
    expect(backdropOpacityForDrag(999, 400)).toBeCloseTo(0.08, 4);
  });

  test('dismisses on fast downward flick or distance threshold', () => {
    expect(shouldDismissSheet(-10, 900, 500)).toBe(false);
    expect(shouldDismissSheet(24, 700, 500)).toBe(true);
    expect(shouldDismissSheet(10, 700, 500)).toBe(false);
    expect(shouldDismissSheet(125, 0, 500)).toBe(true);
    expect(shouldDismissSheet(60, 0, 500)).toBe(false);
  });

  test('leaves upward, sideways and scrolled drags to the content', () => {
    expect(shouldDragSheet(0, 10, 0)).toBe(true);
    expect(shouldDragSheet(0, -10, 0)).toBe(false);
    expect(shouldDragSheet(12, 10, 0)).toBe(false);
    expect(shouldDragSheet(0, 10, 40)).toBe(false);
  });
  test('computes velocity-aware exit duration for flick dismiss', () => {
    expect(sheetDismissDuration(300, 0)).toBe(0.2);
    expect(sheetDismissDuration(300, 2000)).toBeCloseTo(0.15, 5);
    expect(sheetDismissDuration(300, 5000)).toBe(0.1);
    expect(sheetDismissDuration(300, 500)).toBe(0.2);
  });
});

describe('@hanskristoffer/nitro-kit/auth cookie jar', () => {
  test('parses multi-cookie Set-Cookie header containing Expires commas', () => {
    const header =
      '__Secure-myapp.session_token=tok1; Path=/; Expires=Wed, 21 Oct 2037 07:28:00 GMT; HttpOnly, myapp.theme=dark; Max-Age=3600';
    const parsed = parseSetCookie(header);
    expect(parsed.get('__Secure-myapp.session_token')?.value).toBe('tok1');
    expect(parsed.get('myapp.theme')?.value).toBe('dark');
    expect(stripSecureCookiePrefix('__Secure-myapp.session_token')).toBe('myapp.session_token');
  });

  test('merges, expires, and formats cookies cleanly', () => {
    const now = Date.UTC(2026, 5, 1, 12, 0, 0);
    const jar1 = mergeSetCookie('myapp.session_token=abc; Max-Age=60', undefined, now);
    expect(formatCookieHeader(jar1, now + 10_000)).toBe('myapp.session_token=abc');
    expect(formatCookieHeader(jar1, now + 120_000)).toBe('');

    const jar2 = mergeSetCookie('myapp.session_token=; Max-Age=0', jar1, now + 10_000);
    expect(formatCookieHeader(jar2, now + 10_000)).toBe('');

    const jar3 = mergeSetCookie('myapp.session_token=; Path=/', jar1, now + 10_000);
    expect(formatCookieHeader(jar3, now + 10_000)).toBe('');

    // Repeated reads of the same jar reuse the cached header and still invalidate on expiry.
    const jar4 = mergeSetCookie('myapp.a=1; Max-Age=30, myapp.b=2; Max-Age=90', undefined, now);
    expect(formatCookieHeader(jar4, now + 5_000)).toBe('myapp.a=1; myapp.b=2');
    expect(formatCookieHeader(jar4, now + 10_000)).toBe('myapp.a=1; myapp.b=2');
    expect(formatCookieHeader(jar4, now + 45_000)).toBe('myapp.b=2');
    expect(formatCookieHeader(jar4, now + 100_000)).toBe('');
  });

  test('ignores an expiry it cannot read instead of failing to save the cookie', () => {
    const now = Date.UTC(2026, 5, 1);
    for (const expiry of ['Expires=soon', 'Max-Age=abc', 'Max-Age=']) {
      const jar = mergeSetCookie(`myapp.session_token=abc; ${expiry}`, undefined, now);
      expect(formatCookieHeader(jar, now + 1e12)).toBe('myapp.session_token=abc');
    }

    const farAway = mergeSetCookie('myapp.session_token=abc; Max-Age=99999999999999', undefined, now);
    expect(formatCookieHeader(farAway, now)).toBe('myapp.session_token=abc');

    const fallsBack = 'myapp.session_token=abc; Max-Age=abc; Expires=Mon, 01 Jun 2026 00:01:00 GMT';
    const jar = mergeSetCookie(fallsBack, undefined, now);
    expect(formatCookieHeader(jar, now + 30_000)).toBe('myapp.session_token=abc');
    expect(formatCookieHeader(jar, now + 90_000)).toBe('');
  });

  test('plugin shares the session with the auth server only', async () => {
    const store = new Map<string, string>();
    const plugin = createNitroCookiePlugin({
      storage: {
        getItem: (k) => store.get(k),
        setItem: (k, v) => void store.set(k, v),
        deleteItem: (k) => void store.delete(k),
      },
      storagePrefix: 'demo',
      cookiePrefix: 'myapp',
      origin: 'myapp://',
    });
    const actions = plugin.getActions(null, null);
    const { init, hooks } = plugin.fetchPlugins[0]!;
    const baseURL = 'https://api.example.com/api/auth';
    await actions.setCookie('myapp.session_token=mine');

    const own = await init('https://api.example.com/other', { baseURL });
    expect(own.options.headers.cookie).toBe('myapp.session_token=mine');

    for (const url of ['https://evil.example/sign-out', 'http://api.example.com/sign-out']) {
      const other = await init(url, { baseURL, headers: { 'x-custom': '1' } });
      expect(other.options.headers).toEqual({ 'x-custom': '1' });
      expect(other.options.credentials).toBe('omit');

      const headers = new Headers({ 'set-cookie': 'myapp.session_token=theirs' });
      await hooks.onSuccess({ request: { url, baseURL }, response: { headers } });
      // The auth server redirected to this url.
      await hooks.onSuccess({ request: { url: baseURL, baseURL }, response: { url, headers } });
      expect(await actions.getCookie()).toBe('myapp.session_token=mine');
    }
  });

  test('plugin captures set-auth-cookie with URL request objects and preserves Headers instances', async () => {
    const store = new Map<string, string>();
    const plugin = createNitroCookiePlugin({
      storage: {
        getItem: (k) => store.get(k),
        setItem: (k, v) => {
          store.set(k, v);
        },
        deleteItem: (k) => {
          store.delete(k);
        },
      },
      storagePrefix: 'demo',
      cookiePrefix: 'platform',
      origin: 'geysierapp://',
    });

    const fetchPlugin = plugin.fetchPlugins[0]!;
    await fetchPlugin.hooks.onSuccess({
      request: {
        url: new URL('https://api.example.com/api/auth/get-session'),
        baseURL: 'https://api.example.com/api/auth',
      },
      response: {
        url: 'https://api.example.com/api/auth/get-session',
        headers: new Headers({
          'set-auth-cookie': '__Secure-platform.session_token=tok_abc; Path=/; Max-Age=3600',
        }),
      },
    });

    const actions = plugin.getActions(null, null);
    expect(await actions.getCookie()).toBe('__Secure-platform.session_token=tok_abc');
    expect([...store.keys()]).toEqual(['demo_cookie']);

    const prepared = await fetchPlugin.init('/get-session', {
      baseURL: 'https://api.example.com/api/auth',
      headers: new Headers({ 'x-custom': '1' }),
    });
    expect(prepared.options.headers['x-custom']).toBe('1');
    expect(prepared.options.headers.cookie).toBe('__Secure-platform.session_token=tok_abc');
    expect(prepared.options.headers['expo-origin']).toBe('geysierapp://');
  });

  test('plugin persists prefixed cookies, sends origin/cookie headers, and clears on sign-out', async () => {
    const store = new Map<string, string>();
    const notified: string[] = [];
    const plugin = createNitroCookiePlugin({
      storage: {
        getItem: (k) => store.get(k),
        setItem: (k, v) => {
          store.set(k, v);
        },
        deleteItem: (k) => {
          store.delete(k);
        },
      },
      storagePrefix: 'demo',
      cookiePrefix: 'myapp',
      origin: 'myapp://',
    });

    const actions = plugin.getActions(null, {
      notify: (sig: string) => notified.push(sig),
    });

    await actions.setCookie('other.cookie=ignored; Path=/');
    expect(await actions.getCookie()).toBe('');

    await actions.setCookie('__Secure-myapp.session_token=secret123; Max-Age=3600');
    expect(await actions.getCookie()).toBe('__Secure-myapp.session_token=secret123');
    expect(notified).toEqual(['$sessionSignal']);

    const fetchPlugin = plugin.fetchPlugins[0]!;
    const prepared = await fetchPlugin.init('/get-session', {
      baseURL: 'https://api.example.com/auth',
      headers: {},
    });
    expect(prepared.options.credentials).toBe('omit');
    expect(prepared.options.headers?.cookie).toBe('__Secure-myapp.session_token=secret123');
    expect(prepared.options.headers?.['expo-origin']).toBe('myapp://');

    await fetchPlugin.init('/sign-out', {
      baseURL: 'https://api.example.com/auth',
      headers: {},
    });
    expect(await actions.getCookie()).toBe('');
  });
});

describe('@hanskristoffer/nitro-kit/query persister', () => {
  test('persists, revives dates, and removes cached clients', () => {
    const persister = createMMKVPersister<{ timestamp: number; startsAt: Date }>({
      id: 'test.query-cache',
      reviver: (k, v) => (k === 'startsAt' && typeof v === 'string' ? new Date(v) : v),
    });

    const sample = { timestamp: 123, startsAt: new Date('2026-12-08T10:00:00.000Z') };
    persister.persistClient(sample);

    const restored = persister.restoreClient();
    expect(restored?.timestamp).toBe(123);
    expect(restored?.startsAt).toBeInstanceOf(Date);
    expect(restored?.startsAt.toISOString()).toBe('2026-12-08T10:00:00.000Z');

    persister.removeClient();
    expect(persister.restoreClient()).toBeUndefined();
  });

  test('writes a burst once, with the latest client, and never after removeClient', async () => {
    const written: string[] = [];
    let stored: string | undefined;
    const persister = createKVPersister<number>({
      key: 'cache',
      throttleMs: 20,
      store: {
        getString: () => stored,
        set: (_key, value) => {
          stored = value;
          written.push(value);
        },
        remove: () => {
          stored = undefined;
        },
        getAllKeys: () => [],
      },
    });
    const wait = () => new Promise((resolve) => setTimeout(resolve, 40));

    for (const client of [1, 2, 3]) persister.persistClient(client);
    expect(written).toEqual([]);
    await wait();
    expect(written).toEqual(['3']);

    persister.persistClient(4);
    persister.flush();
    expect(written).toEqual(['3', '4']);

    persister.persistClient(5);
    persister.removeClient();
    await wait();
    expect(written).toEqual(['3', '4']);
    expect(persister.restoreClient()).toBeUndefined();
  });
});

describe('@hanskristoffer/nitro-kit/bundler', () => {
  test('rewrites @orpc/client rest-array destructuring for hermesc', () => {
    const input = 'const fn = async (...[input, options2 = {}]) => { return input; };';
    const output = rewriteOrpcRestDestructuring(input);
    expect(output).toBe('const fn = async (input, options2 = {}) => { return input; };');
    expect(orpcHermesPlugin().name).toBe('hanzio-orpc-hermes');
  });
});
