import { Android, iOS, type HybridObject } from 'nitro-core';

export * from '#nitro/HanzioSync';

export interface SyncFetchRequest {
  /** Unique identifier for cancelling this specific request. */
  requestId: string;
  /** Group tag (e.g. `'screen:sell'`) cancelled in bulk on screen exit. */
  group: string;
  /** Absolute `http:` or `https:` URL. */
  url: string;
  /** HTTP method (`'GET'` or `'POST'`; empty string defaults to `'GET'`). */
  method: string;
  /** UTF-8 request body for `'POST'` requests, or `''` for `'GET'`. */
  body: string;
  /** JSON-encoded `Record<string, string>` of request headers (or `'{}'`). */
  headersJson: string;
  /** Request timeout in milliseconds. */
  timeoutMs: number;
  /** Hex SHA-256 of the previously synced raw response bytes, or `''` if none. */
  knownHash: string;
  /** Previous `ETag` header value sent as `If-None-Match`, or `''` if none. */
  knownEtag: string;
}

export interface SyncFetchResult {
  /** HTTP status code, or `0` when cancelled before receiving a response. */
  status: number;
  /**
   * True when the server returned `304 Not Modified` OR the raw response bytes
   * matched `knownHash`. When true, `body` is always `''` so unchanged payloads
   * never cross JSI into Hermes.
   */
  unchanged: boolean;
  /** True when aborted via `cancel()` or `cancelGroup()`. */
  cancelled: boolean;
  /** Lowercase hex SHA-256 of the response bytes (or `knownHash` on 304/unchanged). */
  hash: string;
  /** Response `ETag` header if present, else `''`. */
  etag: string;
  /** UTF-8 response body. Always `''` when `unchanged` or `cancelled` is true. */
  body: string;
  /** End-to-end native request duration in milliseconds. */
  durationMs: number;
}

@iOS({ language: 'swift', implementation: { className: 'HybridHanzioSync' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioSync' } })
export declare class HanzioSync extends HybridObject {
  public constructor();

  fetchIfChanged(request: SyncFetchRequest): Promise<SyncFetchResult>;
  cancel(requestId: string): void;
  cancelGroup(group: string): void;
  warmOrigin(origin: string): void;
}
