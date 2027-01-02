import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { SigningKeyEntry } from '../core/crypto';
import type { OtaAppConfig, OtaPlatform } from '../core/types';

export function readOtaConfig(root: string): OtaAppConfig {
  const configPath = join(root, 'ota.json');
  if (!existsSync(configPath)) {
    throw new Error(`Missing ota.json at ${configPath}`);
  }
  const raw = JSON.parse(readFileSync(configPath, 'utf8')) as Partial<OtaAppConfig>;
  if (!raw || typeof raw !== 'object') {
    throw new Error(`Invalid ota.json at ${configPath}`);
  }
  if (!raw.app || typeof raw.app !== 'string') {
    throw new Error('ota.json: "app" must be a non-empty string');
  }
  if (!raw.baseUrl || typeof raw.baseUrl !== 'string' || !/^https:\/\//.test(raw.baseUrl)) {
    throw new Error('ota.json: "baseUrl" must be an https:// URL');
  }
  const productionChannel = raw.productionChannel ?? raw.channel ?? 'production';
  const channel = raw.channel ?? productionChannel;
  if (!raw.publicKeys || typeof raw.publicKeys !== 'object' || Object.keys(raw.publicKeys).length === 0) {
    throw new Error('ota.json: "publicKeys" must define at least one ECDSA P-256 public key');
  }
  const signingKeyIds =
    Array.isArray(raw.signingKeyIds) && raw.signingKeyIds.length > 0
      ? raw.signingKeyIds
      : [Object.keys(raw.publicKeys)[0]!];

  for (const keyId of signingKeyIds) {
    if (!raw.publicKeys[keyId]) {
      throw new Error(`ota.json: signingKeyId "${keyId}" is missing from publicKeys`);
    }
  }

  if (raw.initialMajor !== undefined && (!Number.isInteger(raw.initialMajor) || raw.initialMajor < 1)) {
    throw new Error('ota.json: "initialMajor" must be a positive integer');
  }
  if (raw.nativeEpoch !== undefined && (!Number.isInteger(raw.nativeEpoch) || raw.nativeEpoch < 1)) {
    throw new Error('ota.json: "nativeEpoch" must be a positive integer');
  }

  return {
    app: raw.app,
    baseUrl: raw.baseUrl.replace(/\/+$/, ''),
    productionChannel,
    channel,
    initialMajor: raw.initialMajor ?? 1,
    nativeEpoch: raw.nativeEpoch ?? 1,
    publicKeys: raw.publicKeys,
    signingKeyIds,
    previewPublicKeys: raw.previewPublicKeys,
    previewSigningKeyIds: raw.previewSigningKeyIds,
    bootWatchdogMs: raw.bootWatchdogMs,
    policy: {
      ios: raw.policy?.ios ?? {},
      android: raw.policy?.android ?? {},
    },
    extraFingerprintPaths: raw.extraFingerprintPaths,
    ignoreFingerprintPaths: raw.ignoreFingerprintPaths,
  };
}

/** Walk upward from `root` to find the nearest `bun.lock` directory (or `root` if none exists). */
export function findLockfileRoot(root: string): string {
  let current = resolve(root);
  while (true) {
    if (existsSync(join(current, 'bun.lock')) || existsSync(join(current, 'bun.lockb'))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) return resolve(root);
    current = parent;
  }
}

function envKeySuffix(keyId: string): string {
  return keyId.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
}

/**
 * Resolve signing private keys from env vars:
 * - Production/staging: `OTA_SIGNING_PRIVATE_KEY_<KEYID>` (or `OTA_SIGNING_PRIVATE_KEY` when 1 keyId).
 * - Preview (`--preview`): `OTA_PREVIEW_SIGNING_PRIVATE_KEY_<KEYID>` (or `OTA_PREVIEW_SIGNING_PRIVATE_KEY`).
 */
export function resolveSigningKeys(
  config: OtaAppConfig,
  preview: boolean,
  env: Record<string, string | undefined> = process.env,
): SigningKeyEntry[] {
  if (preview) {
    const previewKeys = config.previewPublicKeys;
    if (!previewKeys || Object.keys(previewKeys).length === 0) {
      throw new Error('ota.json must configure "previewPublicKeys" to sign --preview releases');
    }
    const keyIds =
      config.previewSigningKeyIds && config.previewSigningKeyIds.length > 0
        ? config.previewSigningKeyIds
        : [Object.keys(previewKeys)[0]!];

    return keyIds.map((keyId) => {
      const specific = env[`OTA_PREVIEW_SIGNING_PRIVATE_KEY_${envKeySuffix(keyId)}`];
      const fallback = keyIds.length === 1 ? env.OTA_PREVIEW_SIGNING_PRIVATE_KEY : undefined;
      const privateKey = specific ?? fallback;
      if (!privateKey) {
        throw new Error(
          `Missing preview signing private key for keyId "${keyId}". Set OTA_PREVIEW_SIGNING_PRIVATE_KEY_${envKeySuffix(keyId)} or OTA_PREVIEW_SIGNING_PRIVATE_KEY.`,
        );
      }
      return { keyId, privateKey };
    });
  }

  return config.signingKeyIds.map((keyId) => {
    const specific = env[`OTA_SIGNING_PRIVATE_KEY_${envKeySuffix(keyId)}`];
    const fallback = config.signingKeyIds.length === 1 ? env.OTA_SIGNING_PRIVATE_KEY : undefined;
    const privateKey = specific ?? fallback;
    if (!privateKey) {
      throw new Error(
        `Missing signing private key for keyId "${keyId}". Set OTA_SIGNING_PRIVATE_KEY_${envKeySuffix(keyId)} or OTA_SIGNING_PRIVATE_KEY.`,
      );
    }
    return { keyId, privateKey };
  });
}

export function majorsKey(app: string, platform: OtaPlatform): string {
  return `${app}/${platform}/majors.json`;
}

export function devIndexKey(app: string, platform: OtaPlatform): string {
  return `${app}/${platform}/dev-index.json`;
}

export function policyKey(app: string, platform: OtaPlatform, channel: string): string {
  return `${app}/${platform}/${channel}/policy.json`;
}

export function trackKey(
  app: string,
  platform: OtaPlatform,
  channel: string,
  fingerprint: string,
): string {
  return `${app}/${platform}/${channel}/tracks/${fingerprint}.json`;
}

export function bundleKey(
  app: string,
  platform: OtaPlatform,
  channel: string,
  sha256: string,
): string {
  return `${app}/${platform}/${channel}/bundles/${sha256}.hbc`;
}

export function bundlePublicUrl(
  baseUrl: string,
  app: string,
  platform: OtaPlatform,
  channel: string,
  sha256: string,
): string {
  return `${baseUrl.replace(/\/+$/, '')}/${bundleKey(app, platform, channel, sha256)}`;
}

export function assetKey(
  app: string,
  platform: OtaPlatform,
  channel: string,
  sha256: string,
): string {
  return `${app}/${platform}/${channel}/assets/${sha256}`;
}

export function assetPublicUrl(
  baseUrl: string,
  app: string,
  platform: OtaPlatform,
  channel: string,
  sha256: string,
): string {
  return `${baseUrl.replace(/\/+$/, '')}/${assetKey(app, platform, channel, sha256)}`;
}

/** Named after its own hash, so a patch never changes behind a URL that phones and caches keep. */
export function patchKey(app: string, platform: OtaPlatform, channel: string, sha256: string): string {
  return `${app}/${platform}/${channel}/patches/${sha256}`;
}

export function patchPublicUrl(
  baseUrl: string,
  app: string,
  platform: OtaPlatform,
  channel: string,
  sha256: string,
): string {
  return `${baseUrl.replace(/\/+$/, '')}/${patchKey(app, platform, channel, sha256)}`;
}
