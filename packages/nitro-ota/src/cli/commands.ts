import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  generateKeyPair,
  sha256Hex,
  signEnvelope,
  verifyEnvelope,
  type GeneratedKeyPair,
  type SigningKeyEntry,
} from '../core/crypto';
import {
  formatReleaseVersion,
  nextRevision,
  OTA_DEFAULT_WATCHDOG_MS,
  OTA_MAX_TRACK_RELEASES,
} from '../core/selection';
import type {
  OtaAppConfig,
  OtaDevIndexEntry,
  OtaDevIndexPayload,
  OtaMajorRecord,
  OtaMajorsPayload,
  OtaPlatform,
  OtaPolicyPayload,
  OtaPrBlockReason,
  OtaPrPlatformReport,
  OtaPrReport,
  OtaRelease,
  OtaSignedEnvelope,
  OtaStampedConfig,
  OtaTrackPayload,
} from '../core/types';
import {
  bundleKey,
  bundlePublicUrl,
  devIndexKey,
  findLockfileRoot,
  majorsKey,
  policyKey,
  readOtaConfig,
  resolveSigningKeys,
  trackKey,
} from './config';
import {
  computeFingerprint,
  diffFingerprintSources,
  type BundleRunner,
  type FingerprintResult,
} from './fingerprint';
import { createStorageFromEnv, withOptimisticRetry, type OtaStorage } from './r2';

const RUNTIME_PATCH_FILENAME = 'nitro-ui-runtime@0.4.0.patch';
const RUNTIME_PATCH_PACKAGE = 'nitro-ui-runtime@0.4.0';

export interface CommandRuntime {
  storage?: OtaStorage;
  bundleRunner?: BundleRunner;
  env?: Record<string, string | undefined>;
  now?: () => Date;
}

function getStorage(runtime?: CommandRuntime): OtaStorage {
  return runtime?.storage ?? createStorageFromEnv(runtime?.env ?? process.env);
}

function getNow(runtime?: CommandRuntime): Date {
  return runtime?.now ? runtime.now() : new Date();
}

function runGit(cwd: string, args: string[]): { ok: boolean; stdout: string; stderr: string } {
  const proc = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' });
  return {
    ok: proc.exitCode === 0,
    stdout: proc.stdout.toString('utf8').trim(),
    stderr: proc.stderr.toString('utf8').trim(),
  };
}

function getHeadGitSha(cwd: string): string {
  const res = runGit(cwd, ['rev-parse', 'HEAD']);
  if (!res.ok || !res.stdout) {
    throw new Error(`Unable to determine git HEAD SHA in ${cwd}: ${res.stderr}`);
  }
  return res.stdout;
}

function checkGitAncestry(
  cwd: string,
  ancestorSha: string,
  descendantRef = 'HEAD',
): 'ancestor' | 'diverged' | 'missing-object' {
  const exists = runGit(cwd, ['cat-file', '-e', `${ancestorSha}^{commit}`]);
  if (!exists.ok) return 'missing-object';
  const check = runGit(cwd, ['merge-base', '--is-ancestor', ancestorSha, descendantRef]);
  return check.ok ? 'ancestor' : 'diverged';
}

function hasImpactChanges(
  cwd: string,
  base: string,
  head: string,
  impactPaths: readonly string[],
): boolean {
  const diff = runGit(cwd, ['diff', '--name-only', `${base}...${head}`]);
  if (!diff.ok) {
    // Fallback to two-dot diff if merge-base unavailable.
    const twoDot = runGit(cwd, ['diff', '--name-only', base, head]);
    if (!twoDot.ok) return true;
    return matchAnyPrefix(twoDot.stdout.split('\n'), impactPaths);
  }
  return matchAnyPrefix(diff.stdout.split('\n'), impactPaths);
}

function matchAnyPrefix(files: readonly string[], prefixes: readonly string[]): boolean {
  const normalizedPrefixes = prefixes.map((p) => p.replace(/^\.?\//, '').replace(/\/+$/, ''));
  for (const file of files) {
    const trimmed = file.trim().replace(/^\.?\//, '');
    if (!trimmed) continue;
    for (const prefix of normalizedPrefixes) {
      if (trimmed === prefix || trimmed.startsWith(`${prefix}/`)) {
        return true;
      }
    }
  }
  return false;
}

function parseEnvelopeJson(bytes: Uint8Array): OtaSignedEnvelope {
  return JSON.parse(new TextDecoder().decode(bytes)) as OtaSignedEnvelope;
}

async function readVerifiedMajors(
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

async function readVerifiedPolicy(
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

async function readVerifiedTrack(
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
  const trustedKeys = allowPreviewKeys
    ? { ...config.publicKeys, ...(config.previewPublicKeys ?? {}) }
    : config.publicKeys;
  const payload = verifyEnvelope<OtaTrackPayload>(parseEnvelopeJson(obj.body), {
    expectedKind: 'track',
    trustedPublicKeys: trustedKeys,
    expectedApp: config.app,
    expectedPlatform: platform,
    expectedChannel: channel,
    expectedFingerprint: fingerprint,
  });
  return { payload, etag: obj.etag };
}

function findLatestMajorRecord(majors: OtaMajorsPayload): OtaMajorRecord | null {
  let latest: OtaMajorRecord | null = null;
  for (const record of Object.values(majors.byFingerprint)) {
    if (!latest || record.major > latest.major) {
      latest = record;
    }
  }
  return latest;
}

/** Generate an ECDSA P-256 signing keypair and optionally write PEM/public key files. */
export function keygenCommand(options: { keyId?: string; outDir?: string } = {}): GeneratedKeyPair {
  const pair = generateKeyPair(options.keyId ?? 'k1');
  if (options.outDir) {
    mkdirSync(options.outDir, { recursive: true });
    writeFileSync(join(options.outDir, `${pair.keyId}.private.pem`), pair.privateKeyPem, {
      mode: 0o600,
    });
    writeFileSync(join(options.outDir, `${pair.keyId}.public.txt`), `${pair.publicKeyBase64}\n`);
  }
  return pair;
}

/**
 * Copy `patches/nitro-ui-runtime@0.4.0.patch` into `<lockfile-dir>/patches/`
 * and register it in `<lockfile-dir>/package.json` `patchedDependencies`.
 */
export function initPatchCommand(options: { root: string }): {
  patchPath: string;
  packageJsonPath: string;
} {
  const root = resolve(options.root);
  const lockRoot = findLockfileRoot(root);
  const sourcePatch = resolve(import.meta.dir, '../../patches', RUNTIME_PATCH_FILENAME);
  if (!existsSync(sourcePatch)) {
    throw new Error(`Bundled runtime patch not found at ${sourcePatch}`);
  }

  const destDir = join(lockRoot, 'patches');
  mkdirSync(destDir, { recursive: true });
  const destPatch = join(destDir, RUNTIME_PATCH_FILENAME);
  copyFileSync(sourcePatch, destPatch);

  const pkgJsonPath = join(lockRoot, 'package.json');
  if (!existsSync(pkgJsonPath)) {
    throw new Error(`Cannot find package.json at lockfile root ${pkgJsonPath}`);
  }
  const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8')) as Record<string, unknown>;
  const existing =
    pkg.patchedDependencies && typeof pkg.patchedDependencies === 'object'
      ? { ...(pkg.patchedDependencies as Record<string, string>) }
      : {};
  existing[RUNTIME_PATCH_PACKAGE] = `patches/${RUNTIME_PATCH_FILENAME}`;
  pkg.patchedDependencies = existing;
  writeFileSync(pkgJsonPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');

  return { patchPath: destPatch, packageJsonPath: pkgJsonPath };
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

export interface DecideOptions {
  root: string;
  platform: OtaPlatform;
  channel?: string;
  base?: string;
  head?: string;
  impactPaths?: string[];
  otaOnly?: boolean;
}

export async function decideCommand(
  options: DecideOptions,
  runtime?: CommandRuntime,
): Promise<OtaPrPlatformReport> {
  const root = resolve(options.root);
  const config = readOtaConfig(root);
  const channel = options.channel ?? config.channel;
  const storage = getStorage(runtime);

  if (options.impactPaths && options.impactPaths.length > 0 && options.base) {
    const impacted = hasImpactChanges(root, options.base, options.head ?? 'HEAD', options.impactPaths);
    if (!impacted) {
      return {
        platform: options.platform,
        status: 'none',
        explanation: 'No files under impact paths changed.',
      };
    }
  }

  let fp: FingerprintResult;
  try {
    fp = await computeFingerprint({
      root,
      platform: options.platform,
      config,
      bundleRunner: runtime?.bundleRunner,
    });
  } catch (err) {
    return {
      platform: options.platform,
      status: 'failed',
      blockReason: 'bundle-or-config-error',
      explanation: `Failed to compute fingerprint / bundle: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const [majorsRes, policyRes] = await Promise.all([
    readVerifiedMajors(storage, config, options.platform),
    readVerifiedPolicy(storage, config, options.platform, channel),
  ]);

  const majors = majorsRes?.payload ?? null;
  const policy = policyRes?.payload ?? null;
  const record = majors?.byFingerprint[fp.fingerprint];

  if (!record) {
    const latestRecord = majors ? findLatestMajorRecord(majors) : null;
    const changedNativeInputs = latestRecord
      ? diffFingerprintSources(latestRecord.fingerprintSources, fp.sources)
      : undefined;
    const nextMajor = majors ? majors.latestMajor + 1 : (config.initialMajor ?? 1);

    if (options.otaOnly) {
      const list = changedNativeInputs?.length ? ` (${changedNativeInputs.join(', ')})` : '';
      return {
        platform: options.platform,
        status: 'blocked',
        fingerprint: fp.fingerprint,
        changedNativeInputs,
        blockReason: 'native-on-ota-only',
        explanation: `Branch is OTA-only, but native inputs changed${list}. Revert native changes or target main for Major ${nextMajor}.0.`,
      };
    }

    const detail = changedNativeInputs?.length
      ? `Changed native inputs: ${changedNativeInputs.join(', ')}.`
      : 'First native build for this app/platform.';
    return {
      platform: options.platform,
      status: 'major',
      fingerprint: fp.fingerprint,
      major: nextMajor,
      nextVersion: `${nextMajor}.0`,
      changedNativeInputs,
      explanation: `Requires native store build ${nextMajor}.0. ${detail}`,
    };
  }

  // Fingerprint matches a reserved Major.
  if (!options.otaOnly && majors && record.major < majors.latestMajor) {
    return {
      platform: options.platform,
      status: 'blocked',
      fingerprint: fp.fingerprint,
      major: record.major,
      blockReason: 'reverted-to-older-major',
      explanation: `Fingerprint matches older Major ${record.major}, while Major ${majors.latestMajor} is already live. Bump nativeEpoch in ota.json to cut Major ${majors.latestMajor + 1}.0 instead of stranding Major ${majors.latestMajor} users.`,
    };
  }

  if (policy?.minMajor && record.major < policy.minMajor) {
    return {
      platform: options.platform,
      status: 'blocked',
      fingerprint: fp.fingerprint,
      major: record.major,
      blockReason: 'retired-major',
      explanation: `Major ${record.major} is below minMajor ${policy.minMajor}; devices on ${record.major}.x are already forced to update from the store.`,
    };
  }

  const trackRes = await readVerifiedTrack(storage, config, options.platform, channel, fp.fingerprint, false);
  const track = trackRes?.payload ?? null;
  const liveRelease = track?.releases[0];
  const nextMinor = (track?.lastMinor ?? 0) + 1;
  const nextVersion = formatReleaseVersion(record.major, nextMinor, channel, false);

  if (liveRelease) {
    const ancestry = checkGitAncestry(root, liveRelease.gitSha, options.head ?? 'HEAD');
    if (ancestry === 'missing-object') {
      return {
        platform: options.platform,
        status: 'blocked',
        fingerprint: fp.fingerprint,
        major: record.major,
        currentVersion: liveRelease.version,
        blockReason: 'shallow-git-history',
        explanation: `Live OTA ${liveRelease.version} (${liveRelease.gitSha.slice(0, 7)}) is not in local git history. Fetch full history (fetch-depth: 0).`,
      };
    }
    if (ancestry === 'diverged') {
      return {
        platform: options.platform,
        status: 'blocked',
        fingerprint: fp.fingerprint,
        major: record.major,
        currentVersion: liveRelease.version,
        blockReason: 'behind-live-ota',
        explanation: `HEAD does not contain live OTA ${liveRelease.version} (${liveRelease.gitSha.slice(0, 7)}) on Major ${record.major}. Rebase or merge ${liveRelease.gitSha.slice(0, 7)} before publishing so existing fixes are not reverted.`,
      };
    }
  }

  return {
    platform: options.platform,
    status: 'minor',
    fingerprint: fp.fingerprint,
    major: record.major,
    currentVersion: liveRelease?.version ?? `${record.major}.0`,
    nextVersion,
    explanation: `JS-only OTA ${nextVersion} targeting Major ${record.major}.0.`,
  };
}

export interface PrReportOptions {
  root: string;
  platforms: OtaPlatform[];
  channel?: string;
  base?: string;
  head?: string;
  impactPaths?: string[];
  otaOnly?: boolean;
  previewChannel?: string;
  previewScheme?: string;
  previewVersions?: Partial<Record<OtaPlatform, string>>;
}

export async function prReportCommand(
  options: PrReportOptions,
  runtime?: CommandRuntime,
): Promise<OtaPrReport> {
  const reports: OtaPrPlatformReport[] = [];
  for (const platform of options.platforms) {
    const report = await decideCommand(
      {
        root: options.root,
        platform,
        channel: options.channel,
        base: options.base,
        head: options.head,
        impactPaths: options.impactPaths,
        otaOnly: options.otaOnly,
      },
      runtime,
    );
    if (report.status === 'minor' && options.previewChannel) {
      report.previewChannel = options.previewChannel;
      report.previewVersion = options.previewVersions?.[platform];
      if (options.previewScheme) {
        report.previewUrl = `${options.previewScheme}://ota?channel=${encodeURIComponent(options.previewChannel)}`;
      }
    }
    reports.push(report);
  }

  const outcome: 'pass' | 'fail' = reports.some((r) => r.status === 'blocked' || r.status === 'failed')
    ? 'fail'
    : 'pass';

  const markdown = renderPrReportMarkdown(reports, outcome);
  return {
    outcome,
    marker: '<!-- nitro-ota-status -->',
    platforms: reports,
    markdown,
  };
}

const STATUS_BADGE: Record<OtaPrPlatformReport['status'], string> = {
  none: '⚪ None',
  minor: '🟢 Minor (OTA)',
  major: '🔵 Major (Native build)',
  blocked: '🔴 Blocked',
  failed: '🔴 Failed',
};

export function renderPrReportMarkdown(
  reports: readonly OtaPrPlatformReport[],
  outcome: 'pass' | 'fail',
): string {
  const lines: string[] = [
    '<!-- nitro-ota-status -->',
    `### Nitro OTA Release Check — ${outcome === 'pass' ? 'Ready' : 'Action Required'}`,
    '',
    '| Platform | Type | Target | Details |',
    '| --- | --- | --- | --- |',
  ];

  for (const r of reports) {
    const target = r.nextVersion
      ? `\`${r.nextVersion}\``
      : r.major
        ? `Major \`${r.major}\``
        : '—';
    const previewSuffix = r.previewChannel
      ? r.previewUrl
        ? ` Preview: \`${r.previewVersion ?? r.previewChannel}\` ([open](${r.previewUrl}))`
        : ` Preview: \`${r.previewVersion ?? r.previewChannel}\``
      : '';
    lines.push(`| ${r.platform} | ${STATUS_BADGE[r.status]} | ${target} | ${r.explanation}${previewSuffix} |`);
  }

  return lines.join('\n');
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
}

export interface PublishResult {
  release: OtaRelease;
  fingerprint: string;
  channel: string;
  deduplicated: boolean;
  dryRun: boolean;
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

  if (!Number.isInteger(rollout) || rollout < 0 || rollout > 100) {
    throw new Error(`publish: --rollout must be an integer 0..100 (got ${String(rollout)})`);
  }
  if (isPreview && channel === config.productionChannel) {
    throw new Error(
      `publish: refusing --preview on productionChannel "${config.productionChannel}"`,
    );
  }

  const storage = getStorage(runtime);
  const signingKeys = resolveSigningKeys(config, isPreview, runtime?.env);
  const gitSha = options.gitSha ?? getHeadGitSha(root);

  const fp = await computeFingerprint({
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

  if (!isPreview && !options.otaOnly && majorsRes && majorRecord.major < majorsRes.payload.latestMajor && !options.force) {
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

  const bundleSha = sha256Hex(fp.bundleBytes);
  const bundleObjKey = bundleKey(config.app, options.platform, channel, bundleSha);
  const publicUrl = bundlePublicUrl(config.baseUrl, config.app, options.platform, channel, bundleSha);

  // Check ancestry & idempotency before uploading bundle.
  const preTrack = await readVerifiedTrack(storage, config, options.platform, channel, fp.fingerprint, isPreview);
  const preLive = preTrack?.payload.releases[0];
  if (preLive && preLive.gitSha === gitSha && preLive.sha256 === bundleSha) {
    return {
      release: preLive,
      fingerprint: fp.fingerprint,
      channel,
      deduplicated: true,
      dryRun: Boolean(options.dryRun),
    };
  }

  if (!isPreview && !options.allowDiverged && preLive) {
    const ancestry = checkGitAncestry(root, preLive.gitSha, gitSha);
    if (ancestry === 'missing-object') {
      throw new Error(
        `Cannot verify ancestry: live OTA ${preLive.version} (${preLive.gitSha}) is missing from local git history (use fetch-depth: 0).`,
      );
    }
    if (ancestry === 'diverged') {
      throw new Error(
        `Refusing to publish: HEAD (${gitSha.slice(0, 7)}) does not contain live OTA ${preLive.version} (${preLive.gitSha.slice(0, 7)}) on Major ${majorRecord.major}. Rebase/merge onto ${preLive.gitSha.slice(0, 7)} first, rollback ${preLive.version}, or pass --allow-diverged.`,
      );
    }
  }

  if (options.dryRun) {
    const nextMinor = (preTrack?.payload.lastMinor ?? 0) + 1;
    const now = getNow(runtime);
    return {
      release: {
        version: formatReleaseVersion(majorRecord.major, nextMinor, channel, isPreview),
        major: majorRecord.major,
        minor: nextMinor,
        gitSha,
        sha256: bundleSha,
        size: fp.bundleBytes.byteLength,
        url: publicUrl,
        rollout,
        mandatory: Boolean(options.mandatory),
        ...(options.message ? { message: options.message } : {}),
        publishedAt: now.toISOString(),
      },
      fingerprint: fp.fingerprint,
      channel,
      deduplicated: false,
      dryRun: true,
    };
  }

  // Upload immutable content-addressed `.hbc` bundle if not already present.
  const existingBundle = await storage.headObject(bundleObjKey);
  if (!existingBundle) {
    await storage.putObject(bundleObjKey, fp.bundleBytes, {
      contentType: 'application/octet-stream',
      cacheControl: 'public, max-age=31536000, immutable',
    });
  }

  const published = await withOptimisticRetry(async () => {
    const cur = await readVerifiedTrack(storage, config, options.platform, channel, fp.fingerprint, isPreview);
    const prevTrack = cur?.payload;
    const live = prevTrack?.releases[0];
    if (live && live.gitSha === gitSha && live.sha256 === bundleSha) {
      return { release: live, deduplicated: true };
    }

    const now = getNow(runtime);
    const nextMinor = (prevTrack?.lastMinor ?? 0) + 1;
    const release: OtaRelease = {
      version: formatReleaseVersion(majorRecord.major, nextMinor, channel, isPreview),
      major: majorRecord.major,
      minor: nextMinor,
      gitSha,
      sha256: bundleSha,
      size: fp.bundleBytes!.byteLength,
      url: publicUrl,
      rollout,
      mandatory: Boolean(options.mandatory),
      ...(options.message ? { message: options.message } : {}),
      publishedAt: now.toISOString(),
    };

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
      lastMinor: nextMinor,
      revision: nextRevision(prevTrack?.revision, Math.floor(now.getTime() / 1000)),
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
      ...cur.payload,
      revision: nextRevision(cur.payload.revision, Math.floor(now.getTime() / 1000)),
      releases: nextReleases,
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

export async function pruneCommand(
  options: {
    root: string;
    platform: OtaPlatform;
    channel?: string;
    deleteChannel?: boolean;
    keepTracks?: number;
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

  if (options.deleteChannel) {
    if (channel === config.productionChannel) {
      throw new Error(`Refusing --delete-channel on productionChannel "${config.productionChannel}"`);
    }
    const prefix = `${config.app}/${options.platform}/${channel}/`;
    const keys = await storage.listObjects(prefix);
    for (const key of keys) {
      deletedKeys.push(key);
      if (!options.dryRun) {
        await storage.deleteObject(key);
      }
    }
  } else {
    const channelPrefix = `${config.app}/${options.platform}/${channel}/`;
    const tracksPrefix = `${channelPrefix}tracks/`;
    const bundlesPrefix = `${channelPrefix}bundles/`;
    const allTrackKeys = await storage.listObjects(tracksPrefix);
    const policyRes = await readVerifiedPolicy(storage, config, options.platform, channel);
    const minMajor = policyRes?.payload.minMajor ?? 0;

    const loadedTracks: Array<{ key: string; payload: OtaTrackPayload }> = [];
    for (const key of allTrackKeys) {
      const obj = await storage.getObject(key);
      if (!obj) continue;
      try {
        const payload = verifyEnvelope<OtaTrackPayload>(parseEnvelopeJson(obj.body), {
          expectedKind: 'track',
          trustedPublicKeys: { ...config.publicKeys, ...(config.previewPublicKeys ?? {}) },
          expectedApp: config.app,
          expectedPlatform: options.platform,
          expectedChannel: channel,
        });
        loadedTracks.push({ key, payload });
      } catch {
        // Ignore unverified/corrupt files during prune.
      }
    }

    loadedTracks.sort((a, b) => b.payload.major - a.payload.major);
    const keepLimit = options.keepTracks ?? Infinity;
    const referencedShas = new Set<string>();

    loadedTracks.forEach((entry, index) => {
      const retired = minMajor > 0 && entry.payload.major < minMajor;
      const exceedsKeep = index >= keepLimit;
      if (retired || exceedsKeep) {
        deletedKeys.push(entry.key);
        return;
      }
      for (const rel of entry.payload.releases) {
        referencedShas.add(rel.sha256);
      }
    });

    const allBundleKeys = await storage.listObjects(bundlesPrefix);
    for (const key of allBundleKeys) {
      const match = key.match(/\/bundles\/([0-9a-f]+)\.hbc$/);
      if (match && !referencedShas.has(match[1]!)) {
        deletedKeys.push(key);
      }
    }

    if (!options.dryRun) {
      for (const key of deletedKeys) {
        await storage.deleteObject(key);
      }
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

export async function inspectCommand(
  options: { root: string; platform: OtaPlatform; channel?: string; fingerprint?: string },
  runtime?: CommandRuntime,
): Promise<{
  majors: OtaMajorsPayload | null;
  policy: OtaPolicyPayload | null;
  track: OtaTrackPayload | null;
}> {
  const root = resolve(options.root);
  const config = readOtaConfig(root);
  const channel = options.channel ?? config.channel;
  const storage = getStorage(runtime);

  const [majorsRes, policyRes] = await Promise.all([
    readVerifiedMajors(storage, config, options.platform),
    readVerifiedPolicy(storage, config, options.platform, channel),
  ]);

  let track: OtaTrackPayload | null = null;
  if (options.fingerprint) {
    const trackRes = await readVerifiedTrack(
      storage,
      config,
      options.platform,
      channel,
      options.fingerprint,
      true,
    );
    track = trackRes?.payload ?? null;
  }

  return {
    majors: majorsRes?.payload ?? null,
    policy: policyRes?.payload ?? null,
    track,
  };
}

/**
 * Rebuild `<app>/<platform>/dev-index.json` from all existing verified `tracks/*.json` objects.
 * Failures are logged as warnings and never fail `publish`, `rollback`, or `prune`.
 */
async function regenerateDevIndexNonFatal(
  storage: OtaStorage,
  config: OtaAppConfig,
  platform: OtaPlatform,
  signingKeys: readonly SigningKeyEntry[],
  runtime?: CommandRuntime,
): Promise<void> {
  try {
    const prefix = `${config.app}/${platform}/`;
    const keys = await storage.listObjects(prefix);
    const trackKeys = keys.filter((k) => /\/tracks\/[0-9a-f]+\.json$/.test(k));
    const trustedKeys = { ...config.publicKeys, ...(config.previewPublicKeys ?? {}) };
    const entries: OtaDevIndexEntry[] = [];

    for (const key of trackKeys.sort()) {
      const obj = await storage.getObject(key);
      if (!obj) continue;
      try {
        const track = verifyEnvelope<OtaTrackPayload>(parseEnvelopeJson(obj.body), {
          expectedKind: 'track',
          trustedPublicKeys: trustedKeys,
          expectedApp: config.app,
          expectedPlatform: platform,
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
    const existingObj = await storage.getObject(indexKey);
    let prevRevision = 0;
    if (existingObj) {
      try {
        const prev = verifyEnvelope<OtaDevIndexPayload>(parseEnvelopeJson(existingObj.body), {
          expectedKind: 'dev-index',
          trustedPublicKeys: trustedKeys,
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
