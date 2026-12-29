import { resolve } from 'node:path';
import { formatReleaseVersion } from '../core/selection';
import type {
  OtaMajorsPayload,
  OtaPlatform,
  OtaPolicyPayload,
  OtaPrPlatformReport,
  OtaPrReport,
  OtaTrackPayload,
} from '../core/types';
import { readOtaConfig } from './config';
import {
  computeFingerprint,
  diffFingerprintSources,
  writePrebuilt,
  type FingerprintResult,
} from './fingerprint';
import { checkGitAncestry, hasImpactChanges } from './git';
import {
  findLatestMajorRecord,
  getReadStorage,
  readVerifiedMajors,
  readVerifiedPolicy,
  readVerifiedTrack,
  type CommandRuntime,
} from './manifests';

export interface DecideOptions {
  root: string;
  platform: OtaPlatform;
  channel?: string;
  base?: string;
  head?: string;
  impactPaths?: string[];
  otaOnly?: boolean;
  /** Keep the compiled bundle here for `publish --prebuilt`. */
  outDir?: string;
}

export async function decideCommand(
  options: DecideOptions,
  runtime?: CommandRuntime,
): Promise<OtaPrPlatformReport> {
  const root = resolve(options.root);
  const config = readOtaConfig(root);
  const channel = options.channel ?? config.channel;
  const storage = getReadStorage(config, runtime);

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
      keepBundle: options.outDir !== undefined,
      bundleRunner: runtime?.bundleRunner,
    });
    if (options.outDir) writePrebuilt(options.outDir, options.platform, fp);
  } catch (err) {
    return {
      platform: options.platform,
      status: 'failed',
      blockReason: 'bundle-or-config-error',
      explanation: `Failed to compute fingerprint / bundle: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  let majorsRes: Awaited<ReturnType<typeof readVerifiedMajors>>;
  let policyRes: Awaited<ReturnType<typeof readVerifiedPolicy>>;
  try {
    [majorsRes, policyRes] = await Promise.all([
      readVerifiedMajors(storage, config, options.platform),
      readVerifiedPolicy(storage, config, options.platform, channel),
    ]);
  } catch (err) {
    return {
      platform: options.platform,
      status: 'failed',
      fingerprint: fp.fingerprint,
      blockReason: 'manifest-fetch-error',
      explanation: `Failed to read signed manifests from ${config.baseUrl}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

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

  let trackRes: Awaited<ReturnType<typeof readVerifiedTrack>>;
  try {
    trackRes = await readVerifiedTrack(storage, config, options.platform, channel, fp.fingerprint, false);
  } catch (err) {
    return {
      platform: options.platform,
      status: 'failed',
      fingerprint: fp.fingerprint,
      major: record.major,
      blockReason: 'manifest-fetch-error',
      explanation: `Failed to read signed track for Major ${record.major} from ${config.baseUrl}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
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
  outDir?: string;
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
        outDir: options.outDir,
      },
      runtime,
    );
    if (report.status === 'minor' && options.previewChannel) {
      report.previewChannel = options.previewChannel;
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
    const preview = previewCell(r);
    lines.push(
      `| ${r.platform} | ${STATUS_BADGE[r.status]} | ${target} | ${tableText(r.explanation)}${preview} |`,
    );
  }

  return lines.join('\n');
}

/** A build error can span lines and contain pipes, and both would end the table cell. */
function tableText(value: string): string {
  return value.trim().replace(/\|/g, '\\|').replace(/\s*\r?\n\s*/g, '<br>');
}

function previewCell(report: OtaPrPlatformReport): string {
  if (!report.previewChannel) return '';
  const label = `Preview: \`${report.previewChannel}\``;
  return report.previewUrl ? ` ${label} ([open](${report.previewUrl}))` : ` ${label}`;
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
  const storage = getReadStorage(config, runtime);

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
