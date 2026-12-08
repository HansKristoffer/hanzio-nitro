export interface ParsedDeepLink {
  raw: string;
  scheme: string;
  host: string;
  /** Normalized leading-slash path combining custom-scheme host + pathname (e.g. `myapp://booking/123` -> `/booking/123`). */
  path: string;
  params: Record<string, string>;
}

export interface DeepLinkFilterOptions {
  /** Allowed URL schemes without trailing colon (e.g. `['lasauna', 'https']`). */
  schemes?: string[];
  /** Allowed Universal Link hosts when scheme is `http` or `https` (e.g. `['lasauna.dk']`). */
  hosts?: string[];
}

/**
 * Parses both custom-scheme URLs (`myapp://session/42?ref=push`) and Universal
 * Links (`https://example.com/session/42?ref=push`) into a consistent path + params object.
 */
export function parseDeepLink(
  rawUrl: string,
  options: DeepLinkFilterOptions = {},
): ParsedDeepLink | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
  const host = parsed.hostname.toLowerCase();

  if (options.schemes && options.schemes.length > 0) {
    const allowedSchemes = options.schemes.map((s) => s.toLowerCase());
    if (!allowedSchemes.includes(scheme)) return null;
  }

  const isHttp = scheme === 'http' || scheme === 'https';
  if (isHttp && options.hosts && options.hosts.length > 0) {
    const allowedHosts = options.hosts.map((h) => h.toLowerCase());
    if (!allowedHosts.includes(host)) return null;
  }

  // For custom schemes like `myapp://checkout/success`, `host` is the first path segment.
  const rawPath = isHttp
    ? parsed.pathname
    : host
      ? `/${host}${parsed.pathname === '/' ? '' : parsed.pathname}`
      : parsed.pathname;

  const normalizedPath = rawPath.replace(/\/+/g, '/').replace(/\/$/, '') || '/';
  const params: Record<string, string> = {};
  parsed.searchParams.forEach((value, key) => {
    params[key] = value;
  });

  return {
    raw: rawUrl,
    scheme,
    host,
    path: normalizedPath,
    params,
  };
}

export interface DeepLinkListenerOptions extends DeepLinkFilterOptions {
  getInitialUrl: () => string | undefined;
  subscribeIncomingUrl: (listener: (url: string) => void) => () => void;
  onLink: (link: ParsedDeepLink) => void;
  /** Window in ms during which an identical URL emitted back-to-back is ignored (default 1000). */
  dedupeWindowMs?: number;
}

/**
 * Wires cold-start `getInitialUrl()` and warm `subscribeIncomingUrl()` together
 * with automatic URL parsing and cold/warm duplicate suppression.
 */
export function createDeepLinkListener(options: DeepLinkListenerOptions): () => void {
  const dedupeWindowMs = options.dedupeWindowMs ?? 1000;
  let lastUrl = '';
  let lastHandledAt = 0;

  const dispatch = (raw: string): void => {
    const now = Date.now();
    if (raw === lastUrl && now - lastHandledAt < dedupeWindowMs) return;
    const parsed = parseDeepLink(raw, options);
    if (!parsed) return;
    lastUrl = raw;
    lastHandledAt = now;
    options.onLink(parsed);
  };

  const unsubscribe = options.subscribeIncomingUrl(dispatch);
  const initial = options.getInitialUrl();
  if (initial) dispatch(initial);

  return unsubscribe;
}
