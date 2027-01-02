import { createRequire } from 'node:module';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { sha256Hex } from '../core/crypto';
import type { OtaAppConfig, OtaPlatform, OtaRelease, OtaReleasePatch } from '../core/types';
import { bundleKey, patchKey, patchPublicUrl } from './config';
import type { OtaStorage } from './r2';

/** Makes the patch that turns `from` into `to`. */
export type PatchMaker = (from: Uint8Array, to: Uint8Array) => Uint8Array;

/** Phones on one of this many updates before the new one get a patch. */
const MAX_PATCH_BASES = 3;
/** A patch that saves less than this isn't worth the work on the phone. */
const MAX_PATCH_RATIO = 0.75;

/** NitroUI's own patches, from the version that the app uses. */
export async function loadPatchMaker(root: string): Promise<PatchMaker> {
  const cliPackage = createRequire(join(root, 'package.json')).resolve('nitro-ui-cli/package.json');
  const { applyBsdiffPatch, createBsdiffPatch } = await import(
    createRequire(cliPackage).resolve('nitro-ui-bundler/release')
  );
  return (from, to) => {
    const patch: Uint8Array = createBsdiffPatch(from, to);
    if (sha256Hex(applyBsdiffPatch(from, patch)) !== sha256Hex(to)) {
      throw new Error('the patch does not make the same bundle');
    }
    return patch;
  };
}

async function readBundle(storage: OtaStorage, key: string, sha256: string): Promise<Uint8Array | null> {
  const body = (await storage.getObject(key))?.body;
  if (!body) return null;
  if (sha256Hex(body) === sha256) return body;
  // It is stored with gzip, and not every client unpacks that.
  const unpacked = new Uint8Array(gunzipSync(body));
  return sha256Hex(unpacked) === sha256 ? unpacked : null;
}

/**
 * Uploads patches from the updates before this one. Phones can always download the whole bundle, so
 * a problem here is a warning and never stops a release.
 */
export async function publishPatches(options: {
  storage: OtaStorage;
  config: OtaAppConfig;
  platform: OtaPlatform;
  channel: string;
  bundle: Uint8Array;
  previous: readonly OtaRelease[];
  loadMaker: () => Promise<PatchMaker>;
}): Promise<OtaReleasePatch[]> {
  const { storage, config, platform, channel, bundle } = options;
  const bundleSha = sha256Hex(bundle);
  const bases = [...new Set(options.previous.map((release) => release.sha256))]
    .filter((sha256) => sha256 !== bundleSha)
    .slice(0, MAX_PATCH_BASES);
  if (bases.length === 0) return [];

  const patches: OtaReleasePatch[] = [];
  try {
    const makePatch = await options.loadMaker();
    const maxSize = gzipSync(bundle, { level: 9 }).byteLength * MAX_PATCH_RATIO;
    for (const fromSha256 of bases) {
      const from = await readBundle(storage, bundleKey(config.app, platform, channel, fromSha256), fromSha256);
      if (!from) continue;
      const patch = makePatch(from, bundle);
      if (patch.byteLength > maxSize) continue;
      const sha256 = sha256Hex(patch);
      await storage.putObject(patchKey(config.app, platform, channel, sha256), patch, {
        contentType: 'application/octet-stream',
        cacheControl: 'public, max-age=31536000, immutable',
      });
      patches.push({
        fromSha256,
        sha256,
        size: patch.byteLength,
        url: patchPublicUrl(config.baseUrl, config.app, platform, channel, sha256),
      });
    }
  } catch (err) {
    console.warn(
      `[nitro-ota] Warning: no more patches for this update, so phones download all of it: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  return patches;
}
