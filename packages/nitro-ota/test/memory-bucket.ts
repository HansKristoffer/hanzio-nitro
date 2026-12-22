import type { OtaStorage } from '../src/cli/r2';

export function memoryBucket(): OtaStorage & { objects: Map<string, Uint8Array> } {
  const objects = new Map<string, Uint8Array>();
  return {
    objects,
    getObject: async (key) => {
      const body = objects.get(key);
      return body ? { body, etag: null, contentType: null } : null;
    },
    headObject: async (key) => (objects.has(key) ? { etag: null, contentLength: 0 } : null),
    putObject: async (key, body) => {
      objects.set(key, typeof body === 'string' ? new TextEncoder().encode(body) : body);
      return { etag: null };
    },
    deleteObject: async (key) => void objects.delete(key),
    listObjects: async (prefix) => [...objects.keys()].filter((key) => key.startsWith(prefix)),
  };
}
