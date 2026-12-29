export interface SecureCookieStorage {
  getItem(key: string): string | undefined;
  setItem(key: string, value: string): void;
  deleteItem(key: string): void;
}

export interface ParsedCookieAttributes {
  value: string;
  'max-age'?: string;
  expires?: string;
}

interface StoredCookieEntry {
  value: string;
  expires: string | null;
}

type StoredCookieJar = Record<string, StoredCookieEntry>;

export function stripSecureCookiePrefix(name: string): string {
  if (name.startsWith('__Secure-')) return name.slice('__Secure-'.length);
  if (name.startsWith('__Host-')) return name.slice('__Host-'.length);
  return name;
}

/**
 * Splits a combined HTTP `Set-Cookie` header (which may contain commas inside
 * `Expires=Wed, 21 Oct 2026 ...` dates) into individual cookie strings.
 */
function splitSetCookieHeader(header: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let inExpires = false;

  for (let i = 0; i < header.length; i++) {
    const ch = header[i];
    if (!inExpires && header.slice(i, i + 8).toLowerCase() === 'expires=') {
      inExpires = true;
      continue;
    }
    if (inExpires && ch === ';') {
      inExpires = false;
      continue;
    }
    if (!inExpires && ch === ',') {
      const next = header.slice(i + 1).trimStart();
      if (/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+=/.test(next)) {
        parts.push(header.slice(start, i).trim());
        start = i + 1;
      }
    }
  }
  const tail = header.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

export function parseSetCookie(header: string): Map<string, ParsedCookieAttributes> {
  const result = new Map<string, ParsedCookieAttributes>();
  for (const rawCookie of splitSetCookieHeader(header)) {
    const segments = rawCookie.split(';');
    const first = segments.shift();
    if (!first) continue;
    const eq = first.indexOf('=');
    if (eq <= 0) continue;

    const name = first.slice(0, eq).trim();
    const value = first.slice(eq + 1).trim();
    const attrs: ParsedCookieAttributes = { value };

    for (const seg of segments) {
      const idx = seg.indexOf('=');
      if (idx === -1) continue;
      const attrKey = seg.slice(0, idx).trim().toLowerCase();
      const attrVal = seg.slice(idx + 1).trim();
      if (attrKey === 'max-age') attrs['max-age'] = attrVal;
      else if (attrKey === 'expires') attrs.expires = attrVal;
    }

    result.set(name, attrs);
  }
  return result;
}

function parseCookieJar(raw: string | undefined): StoredCookieJar {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as StoredCookieJar;
    }
  } catch {
    /* ignore corrupt cookie jar */
  }
  return {};
}

/** The latest moment a `Date` can hold. */
const MAX_TIME_MS = 8.64e15;

/**
 * When the cookie expires in Unix ms, or `null` for a session cookie. `Max-Age`
 * wins over `Expires`, and a value that can't be read counts as not sent, as in
 * RFC 6265.
 */
function cookieExpiry(attrs: ParsedCookieAttributes, now: number): number | null {
  const maxAge = attrs['max-age'];
  if (maxAge !== undefined && /^-?\d+$/.test(maxAge)) {
    return Math.min(now + Number(maxAge) * 1000, MAX_TIME_MS);
  }
  const expires = Date.parse(attrs.expires ?? '');
  return Number.isNaN(expires) ? null : expires;
}

export function mergeSetCookie(header: string, prevRaw: string | undefined, now = Date.now()): string {
  const parsed = parseSetCookie(header);
  const jar = parseCookieJar(prevRaw);

  parsed.forEach((attrs, name) => {
    const expires = cookieExpiry(attrs, now);
    if (attrs.value === '' || (expires !== null && expires <= now)) {
      delete jar[name];
      return;
    }

    jar[name] = {
      value: attrs.value,
      expires: expires === null ? null : new Date(expires).toISOString(),
    };
  });

  return JSON.stringify(jar);
}

let cachedCookieRaw: string | undefined;
let cachedCookieHeader = '';
let cachedCookieAt = 0;
let cachedCookieEarliestExpiry = Infinity;

export function formatCookieHeader(raw: string | undefined, now = Date.now()): string {
  if (!raw) return '';
  if (raw === cachedCookieRaw && now >= cachedCookieAt && now < cachedCookieEarliestExpiry) {
    return cachedCookieHeader;
  }
  const jar = parseCookieJar(raw);
  const pairs: string[] = [];
  let earliestExpiry = Infinity;

  for (const [name, entry] of Object.entries(jar)) {
    if (entry.expires) {
      const exp = new Date(entry.expires).getTime();
      if (exp <= now) continue;
      if (exp < earliestExpiry) earliestExpiry = exp;
    }
    pairs.push(`${name}=${entry.value}`);
  }

  const header = pairs.join('; ');
  cachedCookieRaw = raw;
  cachedCookieHeader = header;
  cachedCookieAt = now;
  cachedCookieEarliestExpiry = earliestExpiry;
  return header;
}

function hasPrefixedCookies(setCookieHeader: string, cookiePrefix: string): boolean {
  const cookies = parseSetCookie(setCookieHeader);
  for (const name of cookies.keys()) {
    const clean = stripSecureCookiePrefix(name);
    if (clean.startsWith(cookiePrefix)) return true;
  }
  return false;
}

function hasSessionCookieChanged(prevRaw: string | undefined, nextRaw: string): boolean {
  if (!prevRaw) return true;
  const prev = parseCookieJar(prevRaw);
  const next = parseCookieJar(nextRaw);
  const keys = new Set<string>();

  for (const key of Object.keys(prev)) {
    if (key.includes('session_token') || key.includes('session_data')) keys.add(key);
  }
  for (const key of Object.keys(next)) {
    if (key.includes('session_token') || key.includes('session_data')) keys.add(key);
  }

  for (const key of keys) {
    if (prev[key]?.value !== next[key]?.value) return true;
  }
  return false;
}

export interface NitroCookiePluginOptions {
  /** Secure storage adapter (e.g. `{ getItem: device.getSecureItem, ... }`). */
  storage: SecureCookieStorage;
  /** Storage key namespace prefix (stores `<storagePrefix>_cookie`). */
  storagePrefix: string;
  /**
   * The backend's cookie prefix (e.g. `'myapp'`). A response's cookies are stored
   * only if one of them has it, not counting `__Secure-` or `__Host-`.
   */
  cookiePrefix: string;
  /** Custom app origin sent in the origin header (e.g. `'myapp://'`). */
  origin: string;
  /** Header carrying the mobile origin (defaults to `'expo-origin'` for Better Auth's Expo plugin compatibility). */
  originHeader?: string;
}

interface BetterAuthStoreLike {
  notify?: (signal: string) => void;
  atoms?: {
    session?: {
      get(): Record<string, unknown>;
      set(v: Record<string, unknown>): void;
    };
  };
}

export interface NitroFetchInitOptions {
  baseURL?: string;
  credentials?: 'include' | 'omit' | 'same-origin';
  body?: unknown;
  headers?: unknown;
  [key: string]: unknown;
}

export interface NitroFetchSuccessContext {
  request: { url: string | URL; baseURL?: string };
  /** `url` is where the response came from, which differs from the request's after a redirect. */
  response: { url?: string; headers: { get(name: string): string | null } };
}

function normalizeHeadersRecord(headers: unknown): Record<string, string> {
  if (!headers || typeof headers !== 'object') return {};
  if (Array.isArray(headers)) {
    const out: Record<string, string> = {};
    for (const entry of headers) {
      if (Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'string') {
        out[entry[0]] = entry[1];
      }
    }
    return out;
  }
  if (typeof (headers as { forEach?: unknown }).forEach === 'function') {
    const out: Record<string, string> = {};
    (headers as { forEach(cb: (value: string, key: string) => void): void }).forEach((v, k) => {
      out[k] = v;
    });
    return out;
  }
  return { ...(headers as Record<string, string>) };
}

/** The session belongs to the auth server, so no other host may receive or replace it. */
function isAuthServer(url: URL, baseURL: string | undefined): boolean {
  return baseURL !== undefined && url.origin === new URL(baseURL).origin;
}

export interface NitroCookiePluginActions {
  getCookie: () => Promise<string>;
  setCookie: (header: string) => Promise<void>;
  clearCookie: () => Promise<void>;
}

/**
 * Generic Better Auth client plugin for NitroUI.
 * Persists cookies in secure storage, attaches `cookie` + origin headers on
 * outgoing requests with `credentials: 'omit'`, and captures `set-cookie` responses.
 * Compatible with `better-auth`'s `createAuthClient({ plugins: [...] })` without
 * requiring DOM lib types or overriding built-in endpoints.
 */
export function createNitroCookiePlugin(options: NitroCookiePluginOptions) {
  const cookieKey = `${options.storagePrefix}_cookie`;
  /** Versions up to 0.2.0 left a copy of the session here. Nothing reads it, so it is only cleaned up. */
  const legacySessionKey = `${options.storagePrefix}_session_data`;
  const originHeader = options.originHeader ?? 'expo-origin';
  let storeRef: BetterAuthStoreLike | null = null;

  const clearSession = (): void => {
    options.storage.deleteItem(cookieKey);
    options.storage.deleteItem(legacySessionKey);
    const sessionAtom = storeRef?.atoms?.session;
    if (sessionAtom) {
      sessionAtom.set({
        ...sessionAtom.get(),
        data: null,
        error: null,
        isPending: false,
      });
    }
  };

  const applySetCookie = (header: string): void => {
    if (!hasPrefixedCookies(header, options.cookiePrefix)) return;
    const prev = options.storage.getItem(cookieKey);
    const next = mergeSetCookie(header, prev);
    options.storage.setItem(cookieKey, next);
    if (hasSessionCookieChanged(prev, next)) {
      storeRef?.notify?.('$sessionSignal');
    }
  };

  return {
    id: 'nitro-cookie-jar' as const,
    getActions(_fetch: unknown, $store: unknown): NitroCookiePluginActions {
      storeRef = $store as BetterAuthStoreLike | null;
      return {
        getCookie: async (): Promise<string> => formatCookieHeader(options.storage.getItem(cookieKey)),
        setCookie: async (header: string): Promise<void> => {
          applySetCookie(header);
        },
        clearCookie: async (): Promise<void> => {
          clearSession();
        },
      };
    },
    fetchPlugins: [
      {
        id: 'nitro-cookie-jar',
        name: 'Nitro Cookie Jar',
        hooks: {
          async onSuccess({ request, response }: NitroFetchSuccessContext) {
            const url = new URL(String(request.url));
            const answeredBy = response.url ? new URL(response.url) : url;
            if (!isAuthServer(url, request.baseURL) || !isAuthServer(answeredBy, request.baseURL)) return;

            const setCookie =
              response.headers.get('set-auth-cookie') ?? response.headers.get('set-cookie');
            if (setCookie) applySetCookie(setCookie);

            if (url.pathname.endsWith('/sign-out')) {
              clearSession();
            }
          },
        },
        async init<TOptions extends NitroFetchInitOptions>(url: string, initOptions?: TOptions) {
          const nextOptions = { ...initOptions } as TOptions & {
            credentials: 'omit';
            headers: Record<string, string>;
          };
          nextOptions.credentials = 'omit';
          nextOptions.headers = normalizeHeadersRecord(nextOptions.headers);

          const target = new URL(url, nextOptions.baseURL);
          if (!isAuthServer(target, nextOptions.baseURL)) return { url, options: nextOptions };

          const { pathname } = target;
          const body = nextOptions.body as { idToken?: unknown } | undefined;
          const isIdTokenAuth = body && typeof body === 'object' && body.idToken !== undefined;
          const isLinkSocial = pathname.endsWith('/link-social');
          const cookie =
            !isIdTokenAuth || isLinkSocial
              ? formatCookieHeader(options.storage.getItem(cookieKey))
              : '';

          nextOptions.headers = {
            ...nextOptions.headers,
            ...(cookie ? { cookie } : {}),
            ...(!isIdTokenAuth || isLinkSocial ? { [originHeader]: options.origin } : {}),
            'x-skip-oauth-proxy': 'true',
          };

          if (pathname.endsWith('/sign-out')) {
            clearSession();
          }

          return { url, options: nextOptions };
        },
      },
    ],
  };
}
