import type { HanzioPhotos, PickedPhoto } from './HanzioPhotos.nitro';

export type { HanzioPhotos, PickedPhoto };

export interface PickPhotoOptions {
  /** JPEG compression quality between 0.05 and 1.0 (default 0.85). */
  quality?: number;
  /** Longest side in pixels. Larger photos are scaled down (default: original size). */
  maxDimension?: number;
  /**
   * Also return the photo as `base64` (default true). Turn it off if you only use
   * `uri`: a 12-megapixel photo is several MB of text that crosses into JS.
   */
  includeBase64?: boolean;
}

let cachedInstance: HanzioPhotos | null | undefined;

function getNativePhotos(): HanzioPhotos | null {
  if (cachedInstance !== undefined) return cachedInstance;
  if (typeof globalThis === 'undefined' || !('NitroModulesProxy' in globalThis)) {
    cachedInstance = null;
    return null;
  }
  try {
    const mod = require('#nitro/HanzioPhotos') as { HanzioPhotos: new () => HanzioPhotos };
    cachedInstance = new mod.HanzioPhotos();
    return cachedInstance;
  } catch {
    cachedInstance = null;
    return null;
  }
}

/** False on Android, which has no picker here yet. */
export function isPhotoPickerAvailable(): boolean {
  return getNativePhotos()?.isAvailable() ?? false;
}

/**
 * Resolves to `undefined` when the user cancels. Rejects when the photo can't be
 * loaded, and always on Android.
 */
export async function pickPhoto(options: PickPhotoOptions = {}): Promise<PickedPhoto | undefined> {
  const native = getNativePhotos();
  if (!native) return undefined;
  return native.pickPhoto(
    options.quality ?? 0.85,
    options.maxDimension ?? 0,
    options.includeBase64 ?? true,
  );
}
