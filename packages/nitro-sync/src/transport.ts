import { isNitroRuntimeAvailable } from './store';
import type {
  HanzioSyncNative,
  SyncAbortSignal,
  SyncTransport,
  SyncTransportRequest,
  SyncTransportResult,
} from './types';

declare function require(id: string): unknown;

interface RuntimeAbortController {
  readonly signal: SyncAbortSignal;
  abort(): void;
}

interface RuntimeHeadersLike {
  get(name: string): string | null;
}

export interface FetchResponseLike {
  readonly status: number;
  readonly headers: RuntimeHeadersLike;
  text(): Promise<string>;
}

export interface FetchInitLike {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: SyncAbortSignal;
}

export type FetchLike = (input: string, init?: FetchInitLike) => Promise<FetchResponseLike>;

interface RuntimeGlobals {
  fetch?: FetchLike;
  AbortController?: new () => RuntimeAbortController;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
  crypto?: {
    subtle?: {
      digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer>;
    };
  };
  TextEncoder?: new () => { encode(input: string): Uint8Array };
  Bun?: {
    CryptoHasher?: new (algorithm: string) => {
      update(data: string): void;
      digest(encoding: 'hex'): string;
    };
  };
}

function runtimeGlobals(): RuntimeGlobals {
  return globalThis as unknown as RuntimeGlobals;
}

export function createAbortController(): RuntimeAbortController {
  const Ctor = runtimeGlobals().AbortController;
  if (typeof Ctor === 'function') {
    return new Ctor();
  }
  const listeners = new Set<() => void>();
  let aborted = false;
  return {
    signal: {
      get aborted() {
        return aborted;
      },
      addEventListener(_type, listener) {
        listeners.add(listener);
      },
      removeEventListener(_type, listener) {
        listeners.delete(listener);
      },
    },
    abort() {
      if (aborted) return;
      aborted = true;
      for (const fn of listeners) fn();
      listeners.clear();
    },
  };
}

export class SyncHttpError extends Error {
  readonly status: number;
  readonly body: string;
  readonly url: string;

  constructor(status: number, body: string, url: string) {
    super(`Sync HTTP ${status} for ${url}`);
    this.name = 'SyncHttpError';
    this.status = status;
    this.body = body;
    this.url = url;
  }
}

export class SyncCancelledError extends Error {
  constructor(message = 'Sync request cancelled') {
    super(message);
    this.name = 'AbortError';
  }
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

function normalizeHttpMethod(method?: string): 'GET' | 'POST' {
  if (!method) return 'GET';
  const upper = method.toUpperCase();
  if (upper === 'GET' || upper === 'POST') return upper;
  throw new Error(`HanzioSync only supports GET and POST methods, received '${method}'`);
}

function validateHeaders(headers: Record<string, string>): void {
  for (const [k, v] of Object.entries(headers)) {
    if (!k || /[\r\n\0]/.test(k) || /[\r\n\0]/.test(v)) {
      throw new Error(`Invalid sync HTTP header '${k}'`);
    }
  }
}

function clampTimeoutMs(timeoutMs?: number): number {
  if (timeoutMs === undefined || !Number.isFinite(timeoutMs)) return 15_000;
  return Math.min(300_000, Math.max(500, Math.round(timeoutMs)));
}

/**
 * Computes a hex SHA-256 hash of a UTF-8 string in JS fallback environments
 * (Bun tests, browsers, Node, or Hermes without the native module).
 */
export async function sha256HexUtf8(text: string): Promise<string> {
  const g = runtimeGlobals();
  if (g.Bun && typeof g.Bun.CryptoHasher === 'function') {
    const hasher = new g.Bun.CryptoHasher('sha256');
    hasher.update(text);
    return hasher.digest('hex');
  }

  if (
    g.crypto?.subtle &&
    typeof g.crypto.subtle.digest === 'function' &&
    typeof g.TextEncoder === 'function'
  ) {
    const encoded = new g.TextEncoder().encode(text);
    const digest = await g.crypto.subtle.digest('SHA-256', encoded);
    return bytesToHex(new Uint8Array(digest));
  }

  // Deterministic 64-bit FNV-1a fallback if neither Bun nor WebCrypto exists (bare JS runtime).
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x01000193);
  }
  return `fnv:${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Pure-TypeScript `SyncTransport` backed by `fetch` + `AbortController` + SHA-256.
 * Used automatically in Bun unit tests and non-native environments.
 */
export function createFetchTransport(fetchImpl?: FetchLike): SyncTransport {
  const active = new Map<
    string,
    { group: string; controller: RuntimeAbortController; cancelled: boolean }
  >();

  const cancel = (requestId: string): void => {
    const entry = active.get(requestId);
    if (!entry) return;
    entry.cancelled = true;
    active.delete(requestId);
    entry.controller.abort();
  };

  const cancelGroup = (group: string): void => {
    for (const [id, entry] of active) {
      if (entry.group === group) {
        entry.cancelled = true;
        active.delete(id);
        entry.controller.abort();
      }
    }
  };

  const fetchIfChanged = async (req: SyncTransportRequest): Promise<SyncTransportResult> => {
    const g = runtimeGlobals();
    const doFetch = fetchImpl ?? g.fetch;
    if (typeof doFetch !== 'function') {
      throw new Error('No fetch implementation available for nitro-sync transport.');
    }

    const method = normalizeHttpMethod(req.method);
    const headers: Record<string, string> = { ...(req.headers ?? {}) };
    validateHeaders(headers);

    const hasIfNoneMatch = Object.keys(headers).some(
      (k) => k.toLowerCase() === 'if-none-match',
    );
    if (!hasIfNoneMatch && req.knownEtag) {
      headers['If-None-Match'] = req.knownEtag;
    }

    const startedAt = Date.now();
    const controller = createAbortController();
    const entry = { group: req.group, controller, cancelled: false };
    active.set(req.requestId, entry);

    const timeoutMs = clampTimeoutMs(req.timeoutMs);
    let timedOut = false;
    const timer = g.setTimeout?.(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const response = await doFetch(req.url, {
        method,
        headers,
        ...(method === 'POST' && req.body !== undefined ? { body: req.body } : {}),
        signal: controller.signal,
      });

      if (entry.cancelled) {
        return {
          status: 0,
          unchanged: false,
          cancelled: true,
          hash: req.knownHash ?? '',
          etag: req.knownEtag ?? '',
          body: '',
          durationMs: Math.max(0, Date.now() - startedAt),
        };
      }

      const status = response.status;
      const etag = response.headers.get('etag') ?? '';

      if (status === 304) {
        return {
          status: 304,
          unchanged: true,
          cancelled: false,
          hash: req.knownHash ?? '',
          etag: etag || req.knownEtag || '',
          body: '',
          durationMs: Math.max(0, Date.now() - startedAt),
        };
      }

      const body = await response.text();
      if (entry.cancelled) {
        return {
          status: 0,
          unchanged: false,
          cancelled: true,
          hash: req.knownHash ?? '',
          etag: req.knownEtag ?? '',
          body: '',
          durationMs: Math.max(0, Date.now() - startedAt),
        };
      }

      if (status >= 200 && status <= 299) {
        const hash = await sha256HexUtf8(body);
        if (req.knownHash && hash === req.knownHash) {
          return {
            status,
            unchanged: true,
            cancelled: false,
            hash,
            etag,
            body: '',
            durationMs: Math.max(0, Date.now() - startedAt),
          };
        }
        return {
          status,
          unchanged: false,
          cancelled: false,
          hash,
          etag,
          body,
          durationMs: Math.max(0, Date.now() - startedAt),
        };
      }

      return {
        status,
        unchanged: false,
        cancelled: false,
        hash: '',
        etag,
        body,
        durationMs: Math.max(0, Date.now() - startedAt),
      };
    } catch (err) {
      if (entry.cancelled && !timedOut) {
        return {
          status: 0,
          unchanged: false,
          cancelled: true,
          hash: req.knownHash ?? '',
          etag: req.knownEtag ?? '',
          body: '',
          durationMs: Math.max(0, Date.now() - startedAt),
        };
      }
      if (timedOut) {
        throw new Error(`Sync request timed out after ${timeoutMs}ms: ${req.url}`);
      }
      throw err;
    } finally {
      if (timer !== undefined) g.clearTimeout?.(timer);
      active.delete(req.requestId);
    }
  };

  return { fetchIfChanged, cancel, cancelGroup };
}

let cachedNativeTransport: SyncTransport | null = null;

/**
 * Returns the native `HanzioSync` HybridObject transport when running inside
 * the Nitro runtime on iOS/Android, or `null` otherwise.
 */
export function getNativeSyncTransport(): SyncTransport | null {
  if (cachedNativeTransport) return cachedNativeTransport;
  if (!isNitroRuntimeAvailable()) return null;

  try {
    const mod = require('#nitro/HanzioSync') as { HanzioSync: new () => HanzioSyncNative };
    const native = new mod.HanzioSync();
    cachedNativeTransport = {
      fetchIfChanged: (req) => {
        const method = normalizeHttpMethod(req.method);
        return native.fetchIfChanged({
          requestId: req.requestId,
          group: req.group,
          url: req.url,
          method,
          body: method === 'POST' ? (req.body ?? '') : '',
          headersJson: req.headers ? JSON.stringify(req.headers) : '{}',
          timeoutMs: clampTimeoutMs(req.timeoutMs),
          knownHash: req.knownHash ?? '',
          knownEtag: req.knownEtag ?? '',
        });
      },
      cancel: (requestId) => native.cancel(requestId),
      cancelGroup: (group) => native.cancelGroup(group),
      warmOrigin: (origin) => native.warmOrigin(origin),
    };
    return cachedNativeTransport;
  } catch {
    return null;
  }
}

/**
 * Resolves the native `HanzioSync` transport on iOS/Android, falling back
 * transparently to `createFetchTransport()` in Bun tests and JS-only runtimes.
 */
export function createDefaultTransport(): SyncTransport {
  return getNativeSyncTransport() ?? createFetchTransport();
}
