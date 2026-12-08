export interface TimeoutSignal {
  signal: AbortSignal;
  clear(): void;
}

/**
 * Combines an optional caller `AbortSignal` with a millisecond deadline.
 * Works on Hermes where `AbortSignal.timeout` and `AbortSignal.any` are unavailable.
 */
export function abortAfter(signal: AbortSignal | null | undefined, ms: number): TimeoutSignal {
  const controller = new AbortController();
  const abort = () => {
    if (!controller.signal.aborted) controller.abort();
  };
  const timer = setTimeout(abort, ms);

  if (signal?.aborted) {
    abort();
  } else {
    signal?.addEventListener('abort', abort, { once: true });
  }

  return {
    signal: controller.signal,
    clear: () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    },
  };
}

export interface FetchWithTimeoutInit extends RequestInit {
  timeoutMs?: number;
}

/**
 * Drop-in `fetch` wrapper that aborts after `timeoutMs` while respecting any
 * caller-supplied `AbortSignal`.
 */
export function fetchWithTimeout(
  input: RequestInfo | URL,
  init: FetchWithTimeoutInit = {},
): Promise<Response> {
  const { timeoutMs, signal, ...rest } = init;
  if (!timeoutMs || timeoutMs <= 0) {
    return fetch(input, { ...rest, signal });
  }
  const deadline = abortAfter(signal, timeoutMs);
  return fetch(input, { ...rest, signal: deadline.signal }).finally(deadline.clear);
}
