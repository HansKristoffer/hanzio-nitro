export interface TimeoutSignal {
  signal: AbortSignal;
  clear(): void;
}

export type FetchInput = Parameters<typeof fetch>[0];
export type FetchInit = NonNullable<Parameters<typeof fetch>[1]>;

/**
 * Combines an optional caller `AbortSignal` with a millisecond deadline.
 * Works on Hermes where `AbortSignal.timeout` and `AbortSignal.any` are unavailable.
 */
export function abortAfter(signal: AbortSignal | null | undefined, ms: number): TimeoutSignal {
  const controller = new AbortController();
  const clear = () => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  };
  const abort = () => {
    clear();
    controller.abort();
  };
  const timer = setTimeout(abort, ms);

  if (signal?.aborted) {
    abort();
  } else {
    signal?.addEventListener('abort', abort, { once: true });
  }

  return { signal: controller.signal, clear };
}

export interface FetchWithTimeoutInit extends FetchInit {
  timeoutMs?: number;
}

/**
 * Drop-in `fetch` wrapper that aborts after `timeoutMs` while respecting any
 * caller-supplied `AbortSignal`. Both cover the body too, so a server that sends
 * headers and then stalls cannot hang `response.json()`. For a long stream, use
 * `abortAfter` and call `clear()` once the headers are in.
 */
export function fetchWithTimeout(
  input: FetchInput,
  init: FetchWithTimeoutInit = {},
): Promise<Response> {
  const { timeoutMs, signal, ...rest } = init;
  if (!timeoutMs || timeoutMs <= 0) {
    return fetch(input, { ...rest, signal });
  }
  const deadline = abortAfter(signal, timeoutMs);
  return fetch(input, { ...rest, signal: deadline.signal }).catch((error: unknown) => {
    deadline.clear();
    throw error;
  });
}
