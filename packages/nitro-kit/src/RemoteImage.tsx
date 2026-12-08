import type { ImageProps } from '@nucss/core';
import type { ImageLoader } from 'nitro-ui-renderer/hybrids';
import { useMemo } from 'react';
import { isNitroRuntimeAvailable } from './runtime';

const MAX_CACHE_ENTRIES = 200;
const loaderCache = new Map<string, { url: string; loader: ImageLoader }>();

/**
 * Strips rotating query parameters (e.g. presigned S3/R2/MinIO signatures) so
 * identical remote assets share a single decoded native `ImageLoader`.
 */
export function imageCacheKey(url: string): string {
  const q = url.indexOf('?');
  return q === -1 ? url : url.slice(0, q);
}

export function getRemoteImageLoader(url: string, explicitKey?: string): ImageLoader | undefined {
  if (!url) return undefined;
  const key = explicitKey ?? imageCacheKey(url);
  const existing = loaderCache.get(key);
  if (existing) {
    existing.url = url;
    return existing.loader;
  }

  if (!isNitroRuntimeAvailable()) return undefined;

  const { ImageLoader: NativeImageLoader } = require('nitro-ui-renderer/hybrids') as {
    ImageLoader: typeof ImageLoader;
  };
  const entry: { url: string; loader: ImageLoader } = {
    url,
    loader: new NativeImageLoader(
      async () => {
        const res = await fetch(entry.url);
        if (!res.ok) throw new Error(`Image fetch failed (${res.status})`);
        return res.arrayBuffer();
      },
      { allowCaching: true, decodeOnLoad: true },
    ),
  };

  if (loaderCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = loaderCache.keys().next().value;
    if (oldest !== undefined) loaderCache.delete(oldest);
  }
  loaderCache.set(key, entry);
  return entry.loader;
}

export interface RemoteImageProps extends Omit<ImageProps, 'image'> {
  uri: string | null | undefined;
  cacheKey?: string;
  fallback?: ImageProps['image'];
}

export function RemoteImage({ uri, cacheKey, fallback, recyclingKey, ...rest }: RemoteImageProps) {
  const loader = useMemo(() => {
    if (!uri) return fallback;
    return getRemoteImageLoader(uri, cacheKey) ?? fallback;
  }, [uri, cacheKey, fallback]);

  if (!loader || !isNitroRuntimeAvailable()) return null;

  const { Image } = require('@nucss/core') as typeof import('@nucss/core');

  return (
    <Image
      image={loader}
      recyclingKey={recyclingKey ?? (uri ? imageCacheKey(uri) : undefined)}
      {...rest}
    />
  );
}
