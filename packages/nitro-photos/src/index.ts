import type { HanzioPhotos, PickedPhoto } from './HanzioPhotos.nitro';

export type { HanzioPhotos, PickedPhoto };

export interface PickPhotoOptions {
  /** JPEG compression quality between 0.05 and 1.0 (default 0.85). */
  quality?: number;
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

export async function pickPhoto(options: PickPhotoOptions = {}): Promise<PickedPhoto | undefined> {
  const native = getNativePhotos();
  if (!native) return undefined;
  return native.pickPhoto(options.quality ?? 0.85);
}
