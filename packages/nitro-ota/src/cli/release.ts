import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  generateKeyPair,
  sha256Hex,
  signEnvelope,
  verifyEnvelope,
} from '../core/crypto';
import {
  formatReleaseVersion,
  nextRevision,
  OTA_DEFAULT_WATCHDOG_MS,
  OTA_MAX_TRACK_RELEASES,
  releaseId,
} from '../core/selection';
import type {
  OtaMajorRecord,
  OtaMajorsPayload,
  OtaPlatform,
  OtaPolicyPayload,
  OtaRelease,
  OtaReleaseAsset,
  OtaReleasePatch,
  OtaStampedConfig,
  OtaTrackPayload,
} from '../core/types';
import {
  assetKey,
  assetPublicUrl,
  bundleKey,
  bundlePublicUrl,
  majorsKey,
  policyKey,
  readOtaConfig,
  resolveSigningKeys,
  trackKey,
} from './config';
import { computeFingerprint, readPrebuilt, type FingerprintResult } from './fingerprint';
import { checkGitAncestry, getHeadGitSha, hasFullHistory } from './git';
import {
  getNow,
  getReadStorage,
  getStorage,
  parseEnvelopeJson,
  readVerifiedMajors,
  readVerifiedPolicy,
  readVerifiedTrack,
  regenerateDevIndexNonFatal,
  trustedTrackKeysForChannel,
  type CommandRuntime,
} from './manifests';
import { loadPatchMaker, publishPatches } from './patches';
import { withOptimisticRetry, type S3ListedObject, type S3PutOptions } from './r2';

export interface KeygenResult {
  keyId: string;
  publicKeyBase64: string;
  publicKeyPath: string;
  privateKeyPath: string;
}

/**
 * Write a new ECDSA P-256 signing keypair to two files. The private key is never returned, so it
 * can't end up in a terminal or CI log, and an existing key is never overwritten: installed apps
 * only accept updates signed with the key they were built with.
 */
export function keygenCommand(options: { keyId?: string; outDir: string }): KeygenResult {
  const pair = generateKeyPair(options.keyId ?? 'k1');
  const privateKeyPath = join(options.outDir, `${pair.keyId}.private.pem`);
  const publicKeyPath = join(options.outDir, `${pair.keyId}.public.txt`);
  if (existsSync(privateKeyPath) || existsSync(publicKeyPath)) {
    throw new Error(`keygen: "${pair.keyId}" already exists in ${options.outDir}. Choose another --key-id.`);
  }

  mkdirSync(options.outDir, { recursive: true });
  writeFileSync(privateKeyPath, pair.privateKeyPem, { mode: 0o600, flag: 'wx' });
  writeFileSync(publicKeyPath, `${pair.publicKeyBase64}\n`, { flag: 'wx' });
  return { keyId: pair.keyId, publicKeyBase64: pair.publicKeyBase64, publicKeyPath, privateKeyPath };
}

export async function fingerprintCommand(
  options: { root: string; platform: OtaPlatform },
  runtime?: CommandRuntime,
): Promise<FingerprintResult> {
  const root = resolve(options.root);
  const config = readOtaConfig(root);
  return computeFingerprint({
    root,
    platform: options.platform,
    config,
    bundleRunner: runtime?.bundleRunner,
  });
}

function resolveStampPath(root: string, platform: OtaPlatform): string {
  if (platform === 'android') {
    return join(root, 'android/app/src/main/assets/hanzio-ota.json');
  }
  // iOS: prefer ios/NitroUI/hanzio-ota.json (NitroUI's synchronized root group).
  const nitroUIDir = join(root, 'ios/NitroUI');
  if (existsSync(nitroUIDir)) {
    return join(nitroUIDir, 'hanzio-ota.json');
  }
  return join(root, 'ios/hanzio-ota.json');
}

/**
 * The newest release this commit already contains. Without it, a phone that gets the new store build
 * would go back to that release, or to an older one.
 */
function findIncludedRelease(
  root: string,
  gitSha: string,
  releases: readonly OtaRelease[],
): OtaRelease | undefined {
  return releases.find((release) => {
    const isIncluded = checkGitAncestry(root, release.gitSha, gitSha) === 'ancestor';
    if (!isIncluded && !hasFullHistory(root, gitSha)) {
      throw new Error(
        `Cannot tell if this build already contains OTA ${release.version}: the full git history of ${gitSha.slice(0, 7)} is not here (use fetch-depth: 0).`,
      );
    }
    return isIncluded;
  });
}

export async function stampCommand(
  options: {
    root: string;
    platform: OtaPlatform;
    major: number;
    channel?: string;
    allowDevMenu?: boolean;
    gitSha?: string;
  },
  runtime?: CommandRuntime,
): Promise<{ path: string; stamped: OtaStampedConfig }> {
  const root = resolve(options.root);
  const config = readOtaConfig(root);
  const channel = options.channel ?? config.channel;
  const allowDevMenu = Boolean(options.allowDevMenu);

  if (!Number.isInteger(options.major) || options.major < 1) {
    throw new Error(`stamp: --major must be a positive integer (got ${String(options.major)})`);
  }
  if (allowDevMenu && channel === config.productionChannel) {
    throw new Error(
      `Refusing to stamp --allow-dev-menu on protected productionChannel "${config.productionChannel}". Use a staging or internal channel.`,
    );
  }

  const fp = await computeFingerprint({
    root,
    platform: options.platform,
    config,
    bundleRunner: runtime?.bundleRunner,
  });

  const gitSha = options.gitSha ?? getHeadGitSha(root);
  const storage = getReadStorage(config, runtime);
  const track = await readVerifiedTrack(storage, config, options.platform, channel, fp.fingerprint, false);
  const included = findIncludedRelease(root, gitSha, track?.payload.releases ?? []);
  const now = getNow(runtime);
  const stamped: OtaStampedConfig = {
    schema: 1,
    app: config.app,
    baseUrl: config.baseUrl,
    channel,
    platform: options.platform,
    major: options.major,
    fingerprint: fp.fingerprint,
    buildId: `${gitSha}:${now.toISOString()}`,
    ...(included ? { includedRelease: releaseId(included) } : {}),
    allowDevMenu,
    publicKeys: config.publicKeys,
    ...(allowDevMenu && config.previewPublicKeys
      ? { previewPublicKeys: config.previewPublicKeys }
      : {}),
    bootWatchdogMs: config.bootWatchdogMs ?? OTA_DEFAULT_WATCHDOG_MS,
  };

  const outPath = resolveStampPath(root, options.platform);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(stamped, null, 2)}\n`, 'utf8');
  return { path: outPath, stamped };
}

export interface ReserveMajorResult {
  major: number;
  storeVersion: string;
  fingerprint: string;
  created: boolean;
}

/**
 * Globally reserve a Major number in `<app>/<platform>/majors.json` before `stamp` and native build.
 * Idempotent: returns the existing Major if the fingerprint is already registered.
 */
export async function reserveMajorCommand(
  options: { root: string; platform: OtaPlatform; gitSha?: string },
  runtime?: CommandRuntime,
): Promise<ReserveMajorResult> {
  const root = resolve(options.root);
  const config = readOtaConfig(root);
  const storage = getStorage(runtime);
  const signingKeys = resolveSigningKeys(config, false, runtime?.env);
  const gitSha = options.gitSha ?? getHeadGitSha(root);

  const fp = await computeFingerprint({
    root,
    platform: options.platform,
    config,
    bundleRunner: runtime?.bundleRunner,
  });

  return withOptimisticRetry(async () => {
    const existing = await readVerifiedMajors(storage, config, options.platform);
    const prevPayload = existing?.payload;

    const already = prevPayload?.byFingerprint[fp.fingerprint];
    if (already) {
      return {
        major: already.major,
        storeVersion: `${already.major}.0`,
        fingerprint: fp.fingerprint,
        created: false,
      };
    }

    const now = getNow(runtime);
    const nextMajor = prevPayload ? prevPayload.latestMajor + 1 : (config.initialMajor ?? 1);
    const record: OtaMajorRecord = {
      major: nextMajor,
      fingerprint: fp.fingerprint,
      nativeGitSha: gitSha,
      reservedAt: now.toISOString(),
      fingerprintSources: fp.sources,
    };

    const nextPayload: OtaMajorsPayload = {
      schema: 1,
      kind: 'majors',
      app: config.app,
      platform: options.platform,
      revision: nextRevision(prevPayload?.revision, Math.floor(now.getTime() / 1000)),
      latestMajor: nextMajor,
      byFingerprint: {
        ...(prevPayload?.byFingerprint ?? {}),
        [fp.fingerprint]: record,
      },
    };

    const envelope = signEnvelope(nextPayload, signingKeys);
    await storage.putObject(
      majorsKey(config.app, options.platform),
      JSON.stringify(envelope),
      {
        contentType: 'application/json',
        cacheControl: 'public, max-age=60',
        ...(existing?.etag ? { ifMatch: existing.etag } : { ifNoneMatch: '*' }),
      },
    );

    return {
      major: nextMajor,
      storeVersion: `${nextMajor}.0`,
      fingerprint: fp.fingerprint,
      created: true,
    };
  });
}

export interface PublishOptions {
  root: string;
  platform: OtaPlatform;
  channel?: string;
  preview?: boolean;
  rollout?: number;
  mandatory?: boolean;
  message?: string;
  otaOnly?: boolean;
  allowDiverged?: boolean;
  force?: boolean;
  dryRun?: boolean;
  gitSha?: string;
  /** Folder written by `pr-report --out-dir`. Publishes that bundle instead of building one. */
  prebuilt?: string;
  /** Folder for the source map of this update, which reads its stack traces. It is never uploaded. */
  sourceMapDir?: string;
}

export interface PublishResult {
  release: OtaRelease;
  fingerprint: string;
  channel: string;
  deduplicated: boolean;
  dryRun: boolean;
  sourceMapPath?: string;
}

function assertFastForwardAncestry(
  root: string,
  live: OtaRelease,
  gitSha: string,
  major: number,
): void {
  const ancestry = checkGitAncestry(root, live.gitSha, gitSha);
  if (ancestry === 'missing-object') {
    throw new Error(
      `Cannot verify ancestry: live OTA ${live.version} (${live.gitSha}) is missing from local git history (use fetch-depth: 0).`,
    );
  }
  if (ancestry === 'diverged') {
    throw new Error(
      `Refusing to publish: HEAD (${gitSha.slice(0, 7)}) does not contain live OTA ${live.version} (${live.gitSha.slice(0, 7)}) on Major ${major}. Rebase/merge onto ${live.gitSha.slice(0, 7)} first, rollback ${live.version}, or pass --allow-diverged.`,
    );
  }
}

function isExactHeadMatch(
  live: OtaRelease,
  gitSha: string,
  bundleSha: string,
  rollout: number,
  mandatory: boolean,
): boolean {
  return (
    live.gitSha === gitSha &&
    live.sha256 === bundleSha &&
    (live.rollout ?? 100) === rollout &&
    live.mandatory === mandatory
  );
}

interface ReleaseTarget {
  major: number;
  channel: string;
  isPreview: boolean;
  gitSha: string;
  bundleSha: string;
  bundleSize: number;
  url: string;
  rollout: number;
  mandatory: boolean;
  message?: string;
  assets?: OtaReleaseAsset[];
  patches?: OtaReleasePatch[];
  now: Date;
}

/**
 * The release a publish adds to the head of `prevTrack`. Republishing the live build keeps its
 * version and minor, so changing only rollout or mandatory does not bump the version.
 */
function buildRelease(prevTrack: OtaTrackPayload | undefined, target: ReleaseTarget): OtaRelease {
  const live = prevTrack?.releases[0];
  const sameBuild = live !== undefined && live.gitSha === target.gitSha && live.sha256 === target.bundleSha;
  const minor = sameBuild ? live.minor : (prevTrack?.lastMinor ?? 0) + 1;
  const message = target.message ?? (sameBuild ? live.message : undefined);

  return {
    version: sameBuild ? live.version : formatReleaseVersion(target.major, minor, target.channel, target.isPreview),
    major: target.major,
    minor,
    gitSha: target.gitSha,
    sha256: target.bundleSha,
    size: target.bundleSize,
    url: target.url,
    rollout: target.rollout,
    mandatory: target.mandatory,
    ...(message !== undefined ? { message } : {}),
    ...(target.assets && target.assets.length > 0 ? { assets: target.assets } : {}),
    ...(target.patches && target.patches.length > 0 ? { patches: target.patches } : {}),
    publishedAt: target.now.toISOString(),
  };
}

function writeSourceMap(
  dir: string | undefined,
  platform: OtaPlatform,
  release: OtaRelease,
  sourceMap: Uint8Array | undefined,
): { sourceMapPath?: string } {
  if (!dir) return {};
  if (!sourceMap) {
    console.warn('[nitro-ota] Warning: no source map. NitroUI makes one when app.json has "ota": { "enabled": true }.');
    return {};
  }
  mkdirSync(dir, { recursive: true });
  const sourceMapPath = join(dir, `${platform}-${release.version}-${release.sha256.slice(0, 12)}.hbc.map`);
  writeFileSync(sourceMapPath, sourceMap);
  return { sourceMapPath };
}

export async function publishCommand(
  options: PublishOptions,
  runtime?: CommandRuntime,
): Promise<PublishResult> {
  const root = resolve(options.root);
  const config = readOtaConfig(root);
  const channel = options.channel ?? config.channel;
  const isPreview = Boolean(options.preview);
  const rollout = options.rollout ?? 100;
  const mandatory = Boolean(options.mandatory);

  if (!Number.isInteger(rollout) || rollout < 0 || rollout > 100) {
    throw new Error(`publish: --rollout must be an integer 0..100 (got ${String(rollout)})`);
  }
  if (isPreview && channel === config.productionChannel) {
    throw new Error(
      `publish: refusing --preview on productionChannel "${config.productionChannel}"`,
    );
  }

  if (options.prebuilt && (!isPreview || !options.gitSha)) {
    throw new Error('publish: --prebuilt needs --preview, and --git-sha of the commit it was built from');
  }

  const storage = getStorage(runtime);
  const signingKeys = resolveSigningKeys(config, isPreview, runtime?.env);
  const gitSha = options.gitSha ?? getHeadGitSha(root);

  const fp: Omit<FingerprintResult, 'sources' | 'assetsHash'> = options.prebuilt
    ? readPrebuilt(options.prebuilt, options.platform)
    : await computeFingerprint({
        root,
        platform: options.platform,
        config,
        keepBundle: true,
        bundleRunner: runtime?.bundleRunner,
      });

  if (!fp.bundleBytes || fp.bundleBytes.byteLength === 0) {
    throw new Error('publish: compiled bundle is empty');
  }

  const majorsRes = await readVerifiedMajors(storage, config, options.platform);
  const majorRecord = majorsRes?.payload.byFingerprint[fp.fingerprint];
  if (!majorRecord) {
    throw new Error(
      `Cannot publish OTA: fingerprint ${fp.fingerprint.slice(0, 12)} is not registered in majors.json. Run reserve-major and ship a native build first.`,
    );
  }

  if (
    !isPreview &&
    !options.otaOnly &&
    majorsRes &&
    majorRecord.major < majorsRes.payload.latestMajor &&
    !options.force
  ) {
    throw new Error(
      `Refusing to publish to older Major ${majorRecord.major} while Major ${majorsRes.payload.latestMajor} is live (pass --ota-only for a hotfix branch or --force to override).`,
    );
  }

  if (!isPreview && !options.force) {
    const policyRes = await readVerifiedPolicy(storage, config, options.platform, channel);
    if (policyRes?.payload.minMajor && majorRecord.major < policyRes.payload.minMajor) {
      throw new Error(
        `Refusing to publish to retired Major ${majorRecord.major} (policy minMajor is ${policyRes.payload.minMajor}). Pass --force to override.`,
      );
    }
  }

  const bundleBytes = fp.bundleBytes;
  const bundleSha = sha256Hex(bundleBytes);
  const bundleObjKey = bundleKey(config.app, options.platform, channel, bundleSha);
  const publicUrl = bundlePublicUrl(config.baseUrl, config.app, options.platform, channel, bundleSha);
  const extractedAssets = fp.otaAssets ?? [];
  const releaseAssets: OtaReleaseAsset[] = extractedAssets.map((asset) => ({
    kind: asset.kind,
    name: asset.name,
    ...(asset.scale !== undefined ? { scale: asset.scale } : {}),
    sha256: asset.sha256,
    size: asset.size,
    url: assetPublicUrl(config.baseUrl, config.app, options.platform, channel, asset.sha256),
  }));
  const releaseTarget: ReleaseTarget = {
    major: majorRecord.major,
    channel,
    isPreview,
    gitSha,
    bundleSha,
    bundleSize: bundleBytes.byteLength,
    url: publicUrl,
    rollout,
    mandatory,
    message: options.message,
    ...(releaseAssets.length > 0 ? { assets: releaseAssets } : {}),
    now: getNow(runtime),
  };

  // Pre-upload ancestry & exact-match idempotency check.
  const preTrack = await readVerifiedTrack(storage, config, options.platform, channel, fp.fingerprint, isPreview);
  const preLive = preTrack?.payload.releases[0];
  if (preLive && isExactHeadMatch(preLive, gitSha, bundleSha, rollout, mandatory)) {
    return {
      release: preLive,
      fingerprint: fp.fingerprint,
      channel,
      deduplicated: true,
      dryRun: Boolean(options.dryRun),
      ...writeSourceMap(options.sourceMapDir, options.platform, preLive, fp.sourceMap),
    };
  }

  if (!isPreview && !options.allowDiverged && preLive) {
    assertFastForwardAncestry(root, preLive, gitSha, majorRecord.major);
  }

  if (options.dryRun) {
    return {
      release: buildRelease(preTrack?.payload, releaseTarget),
      fingerprint: fp.fingerprint,
      channel,
      deduplicated: false,
      dryRun: true,
    };
  }

  // A file that a live update uses is safe. Any other one is uploaded again even if it exists, because
  // that makes it new, and `prune` leaves new files alone until the track below names them.
  const previous = preTrack?.payload.releases ?? [];
  const usedShas = new Set(previous.flatMap((rel) => [rel.sha256, ...(rel.assets ?? []).map((asset) => asset.sha256)]));
  const upload = async (key: string, sha256: string, body: () => Uint8Array, putOptions: S3PutOptions) => {
    if (usedShas.has(sha256) && (await storage.headObject(key))) return;
    await storage.putObject(key, body(), { ...putOptions, cacheControl: 'public, max-age=31536000, immutable' });
  };

  // iOS and Android unpack gzip while they download, and it halves the size.
  await upload(bundleObjKey, bundleSha, () => gzipSync(bundleBytes, { level: 9 }), {
    contentType: 'application/octet-stream',
    contentEncoding: 'gzip',
  });

  // Upload immutable content-addressed bitmap images & fonts deduplicated by SHA-256.
  const uploadedAssetShas = new Set<string>();
  for (const asset of extractedAssets) {
    if (uploadedAssetShas.has(asset.sha256)) continue;
    uploadedAssetShas.add(asset.sha256);
    const key = assetKey(config.app, options.platform, channel, asset.sha256);
    await upload(key, asset.sha256, () => asset.bytes, { contentType: asset.contentType });
  }

  // Previews change all the time and few people open them. Their bundle also comes from a pull
  // request, and the job that signs it runs as little as possible on that.
  if (!isPreview) {
    releaseTarget.patches = await publishPatches({
      storage,
      config,
      platform: options.platform,
      channel,
      bundle: bundleBytes,
      previous,
      loadMaker: async () => runtime?.patchMaker ?? (await loadPatchMaker(root)),
    });
  }

  const published = await withOptimisticRetry(async () => {
    const cur = await readVerifiedTrack(storage, config, options.platform, channel, fp.fingerprint, isPreview);
    const prevTrack = cur?.payload;
    const live = prevTrack?.releases[0];
    if (live && isExactHeadMatch(live, gitSha, bundleSha, rollout, mandatory)) {
      return { release: live, deduplicated: true };
    }

    // Re-verify fast-forward ancestry inside the retry loop so a concurrent 412 retry never reverts a newer live OTA.
    if (!isPreview && !options.allowDiverged && live) {
      assertFastForwardAncestry(root, live, gitSha, majorRecord.major);
    }

    const release = buildRelease(prevTrack, releaseTarget);
    const nextLastMinor = Math.max(prevTrack?.lastMinor ?? 0, release.minor);
    const nextReleases = [
      release,
      ...(prevTrack?.releases ?? []).filter((r) => r.sha256 !== bundleSha),
    ].slice(0, OTA_MAX_TRACK_RELEASES);

    const nextTrack: OtaTrackPayload = {
      schema: 1,
      kind: 'track',
      app: config.app,
      channel,
      platform: options.platform,
      fingerprint: fp.fingerprint,
      major: majorRecord.major,
      lastMinor: nextLastMinor,
      revision: nextRevision(prevTrack?.revision, Math.floor(releaseTarget.now.getTime() / 1000)),
      releases: nextReleases,
    };

    const envelope = signEnvelope(nextTrack, signingKeys);
    await storage.putObject(
      trackKey(config.app, options.platform, channel, fp.fingerprint),
      JSON.stringify(envelope),
      {
        contentType: 'application/json',
        cacheControl: 'public, max-age=60',
        ...(cur?.etag ? { ifMatch: cur.etag } : { ifNoneMatch: '*' }),
      },
    );

    return { release, deduplicated: false };
  });

  await regenerateDevIndexNonFatal(storage, config, options.platform, signingKeys, runtime);

  return {
    release: published.release,
    fingerprint: fp.fingerprint,
    channel,
    deduplicated: published.deduplicated,
    dryRun: false,
    ...writeSourceMap(options.sourceMapDir, options.platform, published.release, fp.sourceMap),
  };
}

export async function rollbackCommand(
  options: {
    root: string;
    platform: OtaPlatform;
    channel?: string;
    fingerprint?: string;
    to?: string;
    mandatory?: boolean;
  },
  runtime?: CommandRuntime,
): Promise<{ fingerprint: string; activeVersion: string | null; track: OtaTrackPayload }> {
  const root = resolve(options.root);
  const config = readOtaConfig(root);
  const channel = options.channel ?? config.channel;
  const storage = getStorage(runtime);
  const signingKeys = resolveSigningKeys(config, false, runtime?.env);

  const fingerprint =
    options.fingerprint ??
    (await computeFingerprint({ root, platform: options.platform, config, bundleRunner: runtime?.bundleRunner }))
      .fingerprint;

  const updated = await withOptimisticRetry(async () => {
    const cur = await readVerifiedTrack(storage, config, options.platform, channel, fingerprint, false);
    if (!cur) {
      throw new Error(`No track found at ${trackKey(config.app, options.platform, channel, fingerprint)}`);
    }

    let nextReleases: OtaRelease[];
    if (options.to === 'embedded') {
      nextReleases = [];
    } else if (options.to) {
      const idx = cur.payload.releases.findIndex(
        (r) => r.version === options.to || r.sha256 === options.to,
      );
      if (idx === -1) {
        throw new Error(`Target release "${options.to}" not found in track releases`);
      }
      nextReleases = cur.payload.releases.slice(idx).map((r, i) =>
        i === 0 && options.mandatory ? { ...r, mandatory: true } : r,
      );
    } else {
      // Default rollback drops current head release, exposing previous release (or embedded if none left).
      nextReleases = cur.payload.releases.slice(1).map((r, i) =>
        i === 0 && options.mandatory ? { ...r, mandatory: true } : r,
      );
    }

    const now = getNow(runtime);
    const nextTrack: OtaTrackPayload = {
      schema: 1,
      kind: 'track',
      app: cur.payload.app,
      channel: cur.payload.channel,
      platform: cur.payload.platform,
      fingerprint: cur.payload.fingerprint,
      major: cur.payload.major,
      lastMinor: cur.payload.lastMinor,
      revision: nextRevision(cur.payload.revision, Math.floor(now.getTime() / 1000)),
      releases: nextReleases,
      ...(nextReleases.length === 0 && options.mandatory ? { revertMandatory: true } : {}),
    };

    const envelope = signEnvelope(nextTrack, signingKeys);
    await storage.putObject(
      trackKey(config.app, options.platform, channel, fingerprint),
      JSON.stringify(envelope),
      {
        contentType: 'application/json',
        cacheControl: 'public, max-age=60',
        ...(cur.etag ? { ifMatch: cur.etag } : {}),
      },
    );
    return nextTrack;
  });

  await regenerateDevIndexNonFatal(storage, config, options.platform, signingKeys, runtime);

  return {
    fingerprint,
    activeVersion: updated.releases[0]?.version ?? null,
    track: updated,
  };
}

/** Declaratively sync `ota.json`'s `policy[platform]` (`minMajor`, `storeUrl`) to `<channel>/policy.json`. */
export async function syncPolicyCommand(
  options: { root: string; platform: OtaPlatform; channel?: string },
  runtime?: CommandRuntime,
): Promise<OtaPolicyPayload> {
  const root = resolve(options.root);
  const config = readOtaConfig(root);
  const channel = options.channel ?? config.channel;
  const storage = getStorage(runtime);
  const signingKeys = resolveSigningKeys(config, false, runtime?.env);
  const desired = config.policy[options.platform];

  return withOptimisticRetry(async () => {
    const existing = await readVerifiedPolicy(storage, config, options.platform, channel);
    const now = getNow(runtime);
    const nextPayload: OtaPolicyPayload = {
      schema: 1,
      kind: 'policy',
      app: config.app,
      channel,
      platform: options.platform,
      revision: nextRevision(existing?.payload.revision, Math.floor(now.getTime() / 1000)),
      ...(desired.minMajor !== undefined ? { minMajor: desired.minMajor } : {}),
      ...(desired.storeUrl !== undefined ? { storeUrl: desired.storeUrl } : {}),
    };

    const envelope = signEnvelope(nextPayload, signingKeys);
    await storage.putObject(
      policyKey(config.app, options.platform, channel),
      JSON.stringify(envelope),
      {
        contentType: 'application/json',
        cacheControl: 'public, max-age=60',
        ...(existing?.etag ? { ifMatch: existing.etag } : { ifNoneMatch: '*' }),
      },
    );
    return nextPayload;
  });
}

/** How old an unused file must be before `prune` deletes it, unless told otherwise. */
const DEFAULT_MIN_AGE_HOURS = 24;

export async function pruneCommand(
  options: {
    root: string;
    platform: OtaPlatform;
    channel?: string;
    deleteChannel?: boolean;
    keepTracks?: number;
    /** Keeps unused files younger than this, because a publish uploads them before the track names them. */
    minAgeHours?: number;
    dryRun?: boolean;
    preview?: boolean;
  },
  runtime?: CommandRuntime,
): Promise<{ deletedKeys: string[] }> {
  const root = resolve(options.root);
  const config = readOtaConfig(root);
  const channel = options.channel ?? config.channel;
  const storage = getStorage(runtime);
  const deletedKeys: string[] = [];

  if (options.keepTracks !== undefined && (!Number.isInteger(options.keepTracks) || options.keepTracks < 1)) {
    throw new Error(`prune: --keep-tracks must be a positive integer >= 1 (got ${String(options.keepTracks)})`);
  }

  const minAgeHours = options.minAgeHours ?? DEFAULT_MIN_AGE_HOURS;
  if (!Number.isInteger(minAgeHours) || minAgeHours < 0) {
    throw new Error(`prune: --min-age-hours must be an integer >= 0 (got ${String(options.minAgeHours)})`);
  }
  const newestToDelete = getNow(runtime).getTime() - minAgeHours * 60 * 60 * 1000;
  // Without a date it could be new.
  const isOldEnough = (lastModified: Date | null) =>
    lastModified !== null && lastModified.getTime() <= newestToDelete;

  if (options.deleteChannel) {
    if (channel === config.productionChannel) {
      throw new Error(`Refusing --delete-channel on productionChannel "${config.productionChannel}"`);
    }
    const prefix = `${config.app}/${options.platform}/${channel}/`;
    for (const { key } of await storage.listObjects(prefix)) {
      deletedKeys.push(key);
      if (!options.dryRun) {
        await storage.deleteObject(key);
      }
    }
  } else {
    const channelPrefix = `${config.app}/${options.platform}/${channel}/`;
    const tracksPrefix = `${channelPrefix}tracks/`;
    const bundlesPrefix = `${channelPrefix}bundles/`;
    const assetsPrefix = `${channelPrefix}assets/`;
    const patchesPrefix = `${channelPrefix}patches/`;
    // Before the tracks, so whatever a publish uploads from here on isn't in the list.
    const storedFiles: S3ListedObject[] = [];
    for (const prefix of [bundlesPrefix, assetsPrefix, patchesPrefix]) {
      storedFiles.push(...(await storage.listObjects(prefix)));
    }
    const allTrackKeys = (await storage.listObjects(tracksPrefix)).map((object) => object.key);
    const policyRes = await readVerifiedPolicy(storage, config, options.platform, channel);
    const minMajor = policyRes?.payload.minMajor ?? 0;
    const trustedKeys = trustedTrackKeysForChannel(config, channel, true);

    const loadedTracks: Array<{ key: string; payload: OtaTrackPayload }> = [];
    const unverifiedTrackKeys: string[] = [];

    for (const key of allTrackKeys) {
      const obj = await storage.getObject(key);
      if (!obj) continue;
      try {
        const payload = verifyEnvelope<OtaTrackPayload>(parseEnvelopeJson(obj.body), {
          expectedKind: 'track',
          trustedPublicKeys: trustedKeys,
          expectedApp: config.app,
          expectedPlatform: options.platform,
          expectedChannel: channel,
        });
        loadedTracks.push({ key, payload });
      } catch {
        unverifiedTrackKeys.push(key);
      }
    }

    loadedTracks.sort((a, b) => b.payload.major - a.payload.major);
    const keepLimit = options.keepTracks ?? Infinity;
    const usedKeys = new Set<string>();
    const unusedKeys: string[] = [];
    const retiredTrackKeys: string[] = [];

    loadedTracks.forEach((entry, index) => {
      const retired = minMajor > 0 && entry.payload.major < minMajor;
      const exceedsKeep = index >= keepLimit;
      if (retired || exceedsKeep) {
        retiredTrackKeys.push(entry.key);
        return;
      }
      for (const rel of entry.payload.releases) {
        usedKeys.add(`${bundlesPrefix}${rel.sha256}.hbc`);
        for (const asset of rel.assets ?? []) usedKeys.add(`${assetsPrefix}${asset.sha256}`);
        for (const patch of rel.patches ?? []) usedKeys.add(`${patchesPrefix}${patch.sha256}`);
      }
    });

    for (const key of retiredTrackKeys) {
      if (!options.dryRun) await storage.deleteObject(key);
      deletedKeys.push(key);
    }

    if (unverifiedTrackKeys.length > 0) {
      console.warn(
        `[nitro-ota] Warning: skipping bundle pruning on "${channel}" because ${unverifiedTrackKeys.length} track(s) could not be verified (${unverifiedTrackKeys.join(', ')}).`,
      );
    } else {
      for (const { key, lastModified } of storedFiles) {
        const isOurs = /\/(?:bundles\/[0-9a-f]+\.hbc|assets\/[0-9a-f]+|patches\/[0-9a-f]+)$/.test(key);
        if (isOurs && !usedKeys.has(key) && isOldEnough(lastModified)) unusedKeys.push(key);
      }
    }

    for (const key of unusedKeys) {
      if (!options.dryRun) {
        // A publish may have uploaded it again in the meantime.
        const current = await storage.headObject(key);
        if (!current || !isOldEnough(current.lastModified)) continue;
        await storage.deleteObject(key);
      }
      deletedKeys.push(key);
    }
  }

  if (!options.dryRun) {
    try {
      const signingKeys = resolveSigningKeys(config, Boolean(options.preview), runtime?.env);
      await regenerateDevIndexNonFatal(storage, config, options.platform, signingKeys, runtime);
    } catch {
      // Non-fatal if prune ran without signing key.
    }
  }

  return { deletedKeys };
}
