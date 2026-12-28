import type { ImageProps } from '@nucss/nitro-ui';
import type { ImageLoader } from 'nitro-ui-renderer/hybrids';
import { useMemo } from 'react';
import { isNitroRuntimeAvailable } from './runtime';

const MAX_CACHE_ENTRIES = 200;
const loaderCache = new Map<string, { url: string; loader: ImageLoader }>();

const SIGNATURE_PARAM = /^(x-amz-.+|x-goog-.+|awsaccesskeyid|googleaccessid|key-pair-id)$/;
/** Too generic to drop alone, but part of the signature next to one of the params above. */
const SIGNATURE_COMPANION_PARAM = /^(signature|expires|policy)$/;

/**
 * Drops the rotating signature of a presigned S3, R2, MinIO, GCS or CloudFront
 * URL, so a freshly signed link to the same image reuses its decoded
 * `ImageLoader`. Every other parameter stays, as it can select another image.
 * For any other rotating parameter, pass `cacheKey`.
 */
export function imageCacheKey(url: string): string {
  const queryStart = url.indexOf('?');
  if (queryStart === -1) return url;

  const params = url.slice(queryStart + 1).split('&');
  const nameOf = (param: string): string => param.split('=', 1)[0]!.toLowerCase();
  const signed = params.some((param) => SIGNATURE_PARAM.test(nameOf(param)));
  if (!signed) return url;

  const kept = params.filter((param) => {
    const name = nameOf(param);
    return !SIGNATURE_PARAM.test(name) && !SIGNATURE_COMPANION_PARAM.test(name);
  });
  const resource = url.slice(0, queryStart);
  return kept.length > 0 ? `${resource}?${kept.join('&')}` : resource;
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

  const { Image } = require('@nucss/nitro-ui') as typeof import('@nucss/nitro-ui');

  return (
    <Image
      image={loader}
      recyclingKey={recyclingKey ?? (uri ? imageCacheKey(uri) : undefined)}
      {...rest}
    />
  );
}
