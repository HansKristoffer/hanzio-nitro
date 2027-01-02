import { signEnvelope, verifyEnvelope, type SigningKeyEntry } from '../core/crypto';
import { nextRevision } from '../core/selection';
import type {
  OtaAppConfig,
  OtaDevIndexEntry,
  OtaDevIndexPayload,
  OtaMajorRecord,
  OtaMajorsPayload,
  OtaPlatform,
  OtaPolicyPayload,
  OtaSignedEnvelope,
  OtaTrackPayload,
} from '../core/types';
import { devIndexKey, majorsKey, policyKey, trackKey } from './config';
import type { BundleRunner } from './fingerprint';
import type { PatchMaker } from './patches';
import { createStorageFromEnv, hasStorageCredentials, PublicReadStorage, type OtaStorage } from './r2';

export interface CommandRuntime {
  storage?: OtaStorage;
  bundleRunner?: BundleRunner;
  patchMaker?: PatchMaker;
  env?: Record<string, string | undefined>;
  now?: () => Date;
}

export function getStorage(runtime?: CommandRuntime): OtaStorage {
  return runtime?.storage ?? createStorageFromEnv(runtime?.env ?? process.env);
}

/** For commands that only read. Without credentials they use the public files behind `baseUrl`. */
export function getReadStorage(config: OtaAppConfig, runtime?: CommandRuntime): OtaStorage {
  const env = runtime?.env ?? process.env;
  if (runtime?.storage || hasStorageCredentials(env)) return getStorage(runtime);
  return new PublicReadStorage(config.baseUrl);
}

export function getNow(runtime?: CommandRuntime): Date {
  return runtime?.now ? runtime.now() : new Date();
}

export function parseEnvelopeJson(bytes: Uint8Array): OtaSignedEnvelope {
  return JSON.parse(new TextDecoder().decode(bytes)) as OtaSignedEnvelope;
}

export function trustedTrackKeysForChannel(
  config: OtaAppConfig,
  channel: string,
  allowPreviewKeys: boolean,
): Record<string, string> {
  if (allowPreviewKeys && channel !== config.productionChannel) {
    return { ...config.publicKeys, ...(config.previewPublicKeys ?? {}) };
  }
  return config.publicKeys;
}

export async function readVerifiedMajors(
  storage: OtaStorage,
  config: OtaAppConfig,
  platform: OtaPlatform,
): Promise<{ payload: OtaMajorsPayload; etag: string | null } | null> {
  const key = majorsKey(config.app, platform);
  const obj = await storage.getObject(key);
  if (!obj) return null;
  const payload = verifyEnvelope<OtaMajorsPayload>(parseEnvelopeJson(obj.body), {
    expectedKind: 'majors',
    trustedPublicKeys: config.publicKeys,
    expectedApp: config.app,
    expectedPlatform: platform,
  });
  return { payload, etag: obj.etag };
}

export async function readVerifiedPolicy(
  storage: OtaStorage,
  config: OtaAppConfig,
  platform: OtaPlatform,
  channel: string,
): Promise<{ payload: OtaPolicyPayload; etag: string | null } | null> {
  const key = policyKey(config.app, platform, channel);
  const obj = await storage.getObject(key);
  if (!obj) return null;
  const payload = verifyEnvelope<OtaPolicyPayload>(parseEnvelopeJson(obj.body), {
    expectedKind: 'policy',
    trustedPublicKeys: config.publicKeys,
    expectedApp: config.app,
    expectedPlatform: platform,
    expectedChannel: channel,
  });
  return { payload, etag: obj.etag };
}

export async function readVerifiedTrack(
  storage: OtaStorage,
  config: OtaAppConfig,
  platform: OtaPlatform,
  channel: string,
  fingerprint: string,
  allowPreviewKeys: boolean,
): Promise<{ payload: OtaTrackPayload; etag: string | null } | null> {
  const key = trackKey(config.app, platform, channel, fingerprint);
  const obj = await storage.getObject(key);
  if (!obj) return null;
  const payload = verifyEnvelope<OtaTrackPayload>(parseEnvelopeJson(obj.body), {
    expectedKind: 'track',
    trustedPublicKeys: trustedTrackKeysForChannel(config, channel, allowPreviewKeys),
    expectedApp: config.app,
    expectedPlatform: platform,
    expectedChannel: channel,
    expectedFingerprint: fingerprint,
  });
  return { payload, etag: obj.etag };
}

export function findLatestMajorRecord(majors: OtaMajorsPayload): OtaMajorRecord | null {
  let latest: OtaMajorRecord | null = null;
  for (const record of Object.values(majors.byFingerprint)) {
    if (!latest || record.major > latest.major) {
      latest = record;
    }
  }
  return latest;
}

/**
 * Rebuild `<app>/<platform>/dev-index.json` from all existing verified `tracks/*.json` objects.
 * Failures are logged as warnings and never fail `publish`, `rollback`, or `prune`.
 */
export async function regenerateDevIndexNonFatal(
  storage: OtaStorage,
  config: OtaAppConfig,
  platform: OtaPlatform,
  signingKeys: readonly SigningKeyEntry[],
  runtime?: CommandRuntime,
): Promise<void> {
  try {
    const prefix = `${config.app}/${platform}/`;
    const keys = (await storage.listObjects(prefix)).map((object) => object.key);
    const trackPattern = new RegExp(`^${escapeRegExp(prefix)}([^/]+)/tracks/([0-9a-f]+)\\.json$`);
    const entries: OtaDevIndexEntry[] = [];

    for (const key of keys.sort()) {
      const match = key.match(trackPattern);
      if (!match) continue;
      const [, pathChannel, pathFingerprint] = match;
      const obj = await storage.getObject(key);
      if (!obj) continue;
      try {
        const track = verifyEnvelope<OtaTrackPayload>(parseEnvelopeJson(obj.body), {
          expectedKind: 'track',
          trustedPublicKeys: trustedTrackKeysForChannel(config, pathChannel!, true),
          expectedApp: config.app,
          expectedPlatform: platform,
          expectedChannel: pathChannel!,
          expectedFingerprint: pathFingerprint!,
        });
        entries.push({
          channel: track.channel,
          fingerprint: track.fingerprint,
          major: track.major,
          releases: track.releases.map((r) => ({
            version: r.version,
            sha256: r.sha256,
            minor: r.minor,
            ...(r.message ? { message: r.message } : {}),
            publishedAt: r.publishedAt,
          })),
        });
      } catch {
        // Skip invalid track files.
      }
    }

    const indexKey = devIndexKey(config.app, platform);
    const allTrustedKeys = { ...config.publicKeys, ...(config.previewPublicKeys ?? {}) };
    const existingObj = await storage.getObject(indexKey);
    let prevRevision = 0;
    if (existingObj) {
      try {
        const prev = verifyEnvelope<OtaDevIndexPayload>(parseEnvelopeJson(existingObj.body), {
          expectedKind: 'dev-index',
          trustedPublicKeys: allTrustedKeys,
          expectedApp: config.app,
          expectedPlatform: platform,
        });
        prevRevision = prev.revision;
      } catch {
        prevRevision = 0;
      }
    }

    const now = getNow(runtime);
    const payload: OtaDevIndexPayload = {
      schema: 1,
      kind: 'dev-index',
      app: config.app,
      platform,
      revision: nextRevision(prevRevision, Math.floor(now.getTime() / 1000)),
      tracks: entries,
    };

    const envelope = signEnvelope(payload, signingKeys);
    await storage.putObject(indexKey, JSON.stringify(envelope), {
      contentType: 'application/json',
      cacheControl: 'public, max-age=60',
    });
  } catch (err) {
    console.warn(`[nitro-ota] Warning: failed to refresh dev-index.json: ${String(err)}`);
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
