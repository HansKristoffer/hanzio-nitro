import { createRequire } from 'node:module';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { sha256Hex } from '../core/crypto';
import type { OtaAppConfig, OtaPlatform, OtaRelease, OtaReleasePatch } from '../core/types';
import { bundleKey, patchKey } from './config';
import type { OtaStorage } from './r2';

/** Makes the patch that turns `from` into `to`. */
export type PatchMaker = (from: Uint8Array, to: Uint8Array) => Uint8Array;

/** Phones on one of this many updates before the new one get a patch. */
const MAX_PATCH_BASES = 3;
/** A patch that saves less than this isn't worth the work on the phone. */
const MAX_PATCH_RATIO = 0.75;
/** Up to this size, a patch is part of the signed list that phones read anyway. */
const MAX_INLINE_PATCH_SIZE = 2048;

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

async function readBundle(storage: OtaStorage, { key, sha256 }: PatchBase): Promise<Uint8Array | null> {
  const body = (await storage.getObject(key))?.body;
  if (!body) return null;
  if (sha256Hex(body) === sha256) return body;
  // It is stored with gzip, and not every client unpacks that.
  const unpacked = new Uint8Array(gunzipSync(body));
  return sha256Hex(unpacked) === sha256 ? unpacked : null;
}

/** A bundle that phones may have when they get the update. */
export interface PatchBase {
  sha256: string;
  key: string;
}

/** The updates in `releases`, newest first. */
export function patchBases(
  config: OtaAppConfig,
  platform: OtaPlatform,
  channel: string,
  releases: readonly OtaRelease[],
): PatchBase[] {
  return [...new Set(releases.map((release) => release.sha256))]
    .slice(0, MAX_PATCH_BASES)
    .map((sha256) => ({ sha256, key: bundleKey(config.app, platform, channel, sha256) }));
}

/**
 * Uploads patches that turn each of `bases` into `bundle`. Phones can always download the whole
 * bundle, so a problem here is a warning and never stops a release.
 */
export async function publishPatches(options: {
  storage: OtaStorage;
  config: OtaAppConfig;
  platform: OtaPlatform;
  channel: string;
  bundle: PatchBase | Uint8Array;
  bases: readonly PatchBase[];
  loadMaker: () => Promise<PatchMaker>;
}): Promise<OtaReleasePatch[]> {
  const { storage, config, platform, channel } = options;
  if (options.bases.length === 0) return [];

  const patches: OtaReleasePatch[] = [];
  const uploads: Promise<unknown>[] = [];
  try {
    const [makePatch, bundle, ...bases] = await Promise.all([
      options.loadMaker(),
      options.bundle instanceof Uint8Array ? options.bundle : readBundle(storage, options.bundle),
      ...options.bases.map(async (base) => ({ ...base, bytes: await readBundle(storage, base) })),
    ]);
    if (!bundle) return [];
    const bundleSha = sha256Hex(bundle);
    const maxSize = gzipSync(bundle, { level: 9 }).byteLength * MAX_PATCH_RATIO;
    for (const base of bases) {
      if (!base.bytes || base.sha256 === bundleSha) continue;
      const patch = makePatch(base.bytes, bundle);
      if (patch.byteLength > maxSize) continue;
      const sha256 = sha256Hex(patch);
      uploads.push(
        storage.putObject(patchKey(config.app, platform, channel, sha256), patch, {
          contentType: 'application/octet-stream',
          cacheControl: 'public, max-age=31536000, immutable',
        }),
      );
      patches.push({
        fromSha256: base.sha256,
        sha256,
        size: patch.byteLength,
        ...(patch.byteLength <= MAX_INLINE_PATCH_SIZE ? { data: Buffer.from(patch).toString('base64') } : {}),
      });
    }
    await Promise.all(uploads);
    return patches;
  } catch (err) {
    await Promise.allSettled(uploads);
    console.warn(
      `[nitro-ota] Warning: no patches for this update, so phones download all of it: ${err instanceof Error ? err.message : String(err)}`,
    );
    return [];
  }
}
