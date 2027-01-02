import { createHash, createHmac } from 'node:crypto';

export interface S3ClientConfig {
  /** Full S3 endpoint URL, e.g. "https://<accountId>.r2.cloudflarestorage.com" or "http://127.0.0.1:9000". */
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** S3 signing region (default "auto" for Cloudflare R2). */
  region?: string;
}

export interface S3GetResult {
  body: Uint8Array;
  etag: string | null;
  contentType: string | null;
}

export interface S3HeadResult {
  etag: string | null;
  contentLength: number;
  lastModified: Date | null;
}

export interface S3ListedObject {
  key: string;
  lastModified: Date | null;
}

export interface S3PutOptions {
  contentType?: string;
  contentEncoding?: string;
  cacheControl?: string;
  ifMatch?: string;
  ifNoneMatch?: string;
}

export interface S3PutResult {
  etag: string | null;
}

export class S3PreconditionFailedError extends Error {
  readonly status = 412;
  constructor(key: string) {
    super(`S3 precondition failed (412) for key "${key}"`);
    this.name = 'S3PreconditionFailedError';
  }
}

export interface OtaStorage {
  getObject(key: string): Promise<S3GetResult | null>;
  headObject(key: string): Promise<S3HeadResult | null>;
  putObject(key: string, body: Uint8Array | string, options?: S3PutOptions): Promise<S3PutResult>;
  deleteObject(key: string): Promise<void>;
  listObjects(prefix: string): Promise<S3ListedObject[]>;
}

function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Uint8Array | string, data: string): Uint8Array {
  return new Uint8Array(createHmac('sha256', key).update(data).digest());
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function encodeS3Key(key: string): string {
  return key
    .replace(/^\/+/, '')
    .split('/')
    .map((segment) => encodeRfc3986(segment))
    .join('/');
}

function encodeQueryParam(value: string): string {
  return encodeRfc3986(value);
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8),
  };
}

/** Zero-dependency AWS SigV4 S3/R2 HTTP client using Bun/Node `fetch` and `node:crypto`. */
export class SigV4S3Client implements OtaStorage {
  private readonly endpointUrl: URL;
  private readonly bucket: string;
  private readonly accessKeyId: string;
  private readonly secretAccessKey: string;
  private readonly region: string;

  constructor(config: S3ClientConfig) {
    this.endpointUrl = new URL(config.endpoint.replace(/\/+$/, ''));
    this.bucket = config.bucket;
    this.accessKeyId = config.accessKeyId;
    this.secretAccessKey = config.secretAccessKey;
    this.region = config.region ?? 'auto';
  }

  private async signedFetch(
    method: 'GET' | 'HEAD' | 'PUT' | 'DELETE',
    pathKey: string,
    query: Record<string, string> = {},
    body?: Uint8Array,
    extraHeaders: Record<string, string> = {},
  ): Promise<Response> {
    const encodedPath = pathKey
      ? `/${encodeURIComponent(this.bucket)}/${encodeS3Key(pathKey)}`
      : `/${encodeURIComponent(this.bucket)}`;

    const sortedQueryKeys = Object.keys(query).sort();
    const canonicalQuery = sortedQueryKeys
      .map((k) => `${encodeQueryParam(k)}=${encodeQueryParam(query[k] ?? '')}`)
      .join('&');

    const url = new URL(encodedPath + (canonicalQuery ? `?${canonicalQuery}` : ''), this.endpointUrl);
    const payloadBytes = body ?? new Uint8Array(0);
    const payloadHash = sha256Hex(payloadBytes);
    const { amzDate, dateStamp } = formatAmzDate(new Date());

    const headers: Record<string, string> = {
      host: url.host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
    };

    for (const [k, v] of Object.entries(extraHeaders)) {
      if (v !== undefined && v !== '') {
        headers[k.toLowerCase()] = v;
      }
    }

    const signedHeaderKeys = Object.keys(headers).sort();
    const canonicalHeaders = signedHeaderKeys.map((k) => `${k}:${headers[k]!.trim()}\n`).join('');
    const signedHeaders = signedHeaderKeys.join(';');

    const canonicalRequest = [
      method,
      encodedPath,
      canonicalQuery,
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');

    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join('\n');

    const kDate = hmacSha256(`AWS4${this.secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, this.region);
    const kService = hmacSha256(kRegion, 's3');
    const kSigning = hmacSha256(kService, 'aws4_request');
    const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');

    const authorization =
      `AWS4-HMAC-SHA256 Credential=${this.accessKeyId}/${credentialScope}, ` +
      `SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const fetchHeaders = new Headers();
    for (const [k, v] of Object.entries(headers)) {
      if (k === 'host') continue;
      fetchHeaders.set(k, v);
    }
    fetchHeaders.set('authorization', authorization);

    return fetch(url.toString(), {
      method,
      headers: fetchHeaders,
      body: method === 'PUT' ? Buffer.from(payloadBytes) : undefined,
    });
  }

  async getObject(key: string): Promise<S3GetResult | null> {
    const res = await this.signedFetch('GET', key);
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`S3 GET ${key} failed (${res.status}): ${await res.text()}`);
    }
    const arrayBuffer = await res.arrayBuffer();
    return {
      body: new Uint8Array(arrayBuffer),
      etag: res.headers.get('etag'),
      contentType: res.headers.get('content-type'),
    };
  }

  async headObject(key: string): Promise<S3HeadResult | null> {
    const res = await this.signedFetch('HEAD', key);
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`S3 HEAD ${key} failed (${res.status})`);
    }
    const len = Number.parseInt(res.headers.get('content-length') ?? '0', 10);
    return {
      etag: res.headers.get('etag'),
      contentLength: Number.isFinite(len) ? len : 0,
      lastModified: parseDate(res.headers.get('last-modified')),
    };
  }

  async putObject(
    key: string,
    body: Uint8Array | string,
    options: S3PutOptions = {},
  ): Promise<S3PutResult> {
    const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body;
    const extra: Record<string, string> = {};
    if (options.contentType) extra['content-type'] = options.contentType;
    if (options.contentEncoding) extra['content-encoding'] = options.contentEncoding;
    if (options.cacheControl) extra['cache-control'] = options.cacheControl;
    if (options.ifMatch) extra['if-match'] = options.ifMatch;
    if (options.ifNoneMatch) extra['if-none-match'] = options.ifNoneMatch;

    const res = await this.signedFetch('PUT', key, {}, bytes, extra);
    if (res.status === 412) {
      throw new S3PreconditionFailedError(key);
    }
    if (!res.ok) {
      throw new Error(`S3 PUT ${key} failed (${res.status}): ${await res.text()}`);
    }
    return { etag: res.headers.get('etag') };
  }

  async deleteObject(key: string): Promise<void> {
    const res = await this.signedFetch('DELETE', key);
    if (res.status === 404) return;
    if (!res.ok) {
      throw new Error(`S3 DELETE ${key} failed (${res.status}): ${await res.text()}`);
    }
  }

  async listObjects(prefix: string): Promise<S3ListedObject[]> {
    const objects: S3ListedObject[] = [];
    let continuationToken: string | undefined;

    while (true) {
      const query: Record<string, string> = {
        'list-type': '2',
        prefix,
      };
      if (continuationToken) {
        query['continuation-token'] = continuationToken;
      }

      const res = await this.signedFetch('GET', '', query);
      if (res.status === 404) return objects;
      if (!res.ok) {
        throw new Error(`S3 ListObjectsV2 (${prefix}) failed (${res.status}): ${await res.text()}`);
      }
      const xml = await res.text();
      for (const [, entry] of xml.matchAll(/<Contents>(.*?)<\/Contents>/gs)) {
        const key = entry!.match(/<Key>([^<]+)<\/Key>/)?.[1];
        const modified = entry!.match(/<LastModified>([^<]+)<\/LastModified>/)?.[1];
        if (key) objects.push({ key: decodeXmlEntities(key), lastModified: parseDate(modified) });
      }
      const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
      const nextToken = xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)?.[1];
      if (!truncated || !nextToken) break;
      continuationToken = decodeXmlEntities(nextToken);
    }

    return objects;
  }
}

/**
 * Reads the signed files the way the app does, over `baseUrl` and without credentials, so a job
 * that runs pull request code needs no secret.
 */
export class PublicReadStorage implements OtaStorage {
  constructor(private readonly baseUrl: string) {}

  async getObject(key: string): Promise<S3GetResult | null> {
    const res = await fetch(`${this.baseUrl}/${encodeS3Key(key)}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GET ${res.url} failed (${res.status})`);
    return {
      body: new Uint8Array(await res.arrayBuffer()),
      etag: res.headers.get('etag'),
      contentType: res.headers.get('content-type'),
    };
  }

  headObject(): never {
    return this.refuse();
  }

  putObject(): never {
    return this.refuse();
  }

  deleteObject(): never {
    return this.refuse();
  }

  listObjects(): never {
    return this.refuse();
  }

  private refuse(): never {
    throw new Error('Reading over baseUrl is read-only. Set the OTA_R2_* credentials to change anything.');
  }
}

function parseDate(value: string | null | undefined): Date | null {
  const date = new Date(value ?? Number.NaN);
  return Number.isNaN(date.getTime()) ? null : date;
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

/** Runs `work` for every item, a few at a time. */
export async function inParallel<T>(items: readonly T[], work: (item: T) => Promise<void>, limit = 8): Promise<void> {
  const queue = items.values();
  const worker = async () => {
    for (const item of queue) await work(item);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/** Retry an optimistic-concurrency read-modify-write operation on S3 412 conflicts. */
export async function withOptimisticRetry<T>(
  operation: () => Promise<T>,
  maxAttempts = 4,
): Promise<T> {
  let attempt = 0;
  while (true) {
    attempt += 1;
    try {
      return await operation();
    } catch (err) {
      if (err instanceof S3PreconditionFailedError && attempt < maxAttempts) {
        continue;
      }
      throw err;
    }
  }
}

/** Whether the environment holds an `OTA_R2_*` / `OTA_S3_*` access key. */
export function hasStorageCredentials(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.OTA_R2_ACCESS_KEY_ID || env.OTA_S3_ACCESS_KEY_ID);
}

/** Resolve S3/R2 storage configuration from standard `OTA_R2_*` / `OTA_S3_*` environment variables. */
export function createStorageFromEnv(env: Record<string, string | undefined> = process.env): SigV4S3Client {
  const bucket = env.OTA_R2_BUCKET ?? env.OTA_S3_BUCKET;
  const accessKeyId = env.OTA_R2_ACCESS_KEY_ID ?? env.OTA_S3_ACCESS_KEY_ID;
  const secretAccessKey = env.OTA_R2_SECRET_ACCESS_KEY ?? env.OTA_S3_SECRET_ACCESS_KEY;
  const endpoint =
    env.OTA_S3_ENDPOINT ??
    (env.OTA_R2_ACCOUNT_ID ? `https://${env.OTA_R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : undefined);
  const region = env.OTA_S3_REGION ?? 'auto';

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error(
      'Missing S3/R2 credentials. Set OTA_R2_ACCOUNT_ID (or OTA_S3_ENDPOINT), OTA_R2_BUCKET, OTA_R2_ACCESS_KEY_ID, and OTA_R2_SECRET_ACCESS_KEY.',
    );
  }

  return new SigV4S3Client({ endpoint, bucket, accessKeyId, secretAccessKey, region });
}
