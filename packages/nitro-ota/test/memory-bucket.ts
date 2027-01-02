import type { OtaStorage } from '../src/cli/r2';

/** A bucket in memory. `modified` has the upload time of every file, which a test can change. */
export function memoryBucket(
  now: () => Date = () => new Date(),
): OtaStorage & { objects: Map<string, Uint8Array>; modified: Map<string, Date> } {
  const objects = new Map<string, Uint8Array>();
  const modified = new Map<string, Date>();
  const lastModified = (key: string) => modified.get(key) ?? null;
  return {
    objects,
    modified,
    getObject: async (key) => {
      const body = objects.get(key);
      return body ? { body, etag: null, contentType: null } : null;
    },
    headObject: async (key) =>
      objects.has(key) ? { etag: null, contentLength: 0, lastModified: lastModified(key) } : null,
    putObject: async (key, body) => {
      objects.set(key, typeof body === 'string' ? new TextEncoder().encode(body) : body);
      modified.set(key, now());
      return { etag: null };
    },
    deleteObject: async (key) => void objects.delete(key),
    listObjects: async (prefix) =>
      [...objects.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key, lastModified: lastModified(key) })),
  };
}
