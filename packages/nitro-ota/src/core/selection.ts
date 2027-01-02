import {
  OTA_EMBEDDED_TARGET,
  type OtaCheckResult,
  type OtaEnvelopeKind,
  type OtaPolicyPayload,
  type OtaRelease,
  type OtaTrackPayload,
  type OtaTrackRelease,
} from './types';

export const OTA_MAX_TRACK_RELEASES = 10;

export const OTA_DEFAULT_WATCHDOG_MS = 10_000;

/** Compute a monotonic positive revision that never regresses even after object recreation. */
export function nextRevision(previousRevision: number | undefined, nowEpochSeconds?: number): number {
  const prev = typeof previousRevision === 'number' && Number.isFinite(previousRevision)
    ? Math.max(0, Math.floor(previousRevision))
    : 0;
  const epoch = nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  return Math.max(prev + 1, Math.max(1, Math.floor(epoch)));
}

/**
 * Format the human-readable release version.
 * - Release channels: `"<major>.<minor>"` (e.g. `"1.1"`, `"2.3"`).
 * - Preview channels: `"<major>.<channel>.<minor>"` (e.g. `"1.pr-102.1"`).
 */
export function formatReleaseVersion(
  major: number,
  minor: number,
  channel: string,
  isPreview: boolean,
): string {
  if (!isPreview) return `${major}.${minor}`;
  const sanitizedChannel = channel.replace(/[^a-zA-Z0-9._-]/g, '-');
  return `${major}.${sanitizedChannel}.${minor}`;
}

/**
 * Deterministic 0..99 rollout bucket derived from the first 4 bytes (big-endian uint32)
 * of SHA-256("<installId>:<releaseKey>").
 */
export function computeRolloutBucketFromSha256Hex(sha256Hex: string): number {
  const prefix = sha256Hex.slice(0, 8);
  if (!/^[0-9a-fA-F]{8}$/.test(prefix)) {
    throw new Error(`Invalid SHA-256 hex digest for rollout bucketing: "${sha256Hex}"`);
  }
  const value = Number.parseInt(prefix, 16) >>> 0;
  return value % 100;
}

/**
 * Determine whether a device with `installId` is eligible for `release`.
 * Uses `sha256Hex(`${installId}:${release.sha256}`)` so bucketing is deterministic,
 * monotonically ramps with `rollout` (10 -> 50 -> 100), and shuffles across distinct releases.
 */
export function isReleaseEligibleForRollout(
  installId: string,
  release: Pick<OtaRelease, 'sha256' | 'rollout'>,
  sha256Hex: (input: string) => string,
): boolean {
  const rollout = release.rollout ?? 100;
  if (rollout >= 100) return true;
  if (rollout <= 0) return false;
  const digest = sha256Hex(`${installId}:${release.sha256}`);
  return computeRolloutBucketFromSha256Hex(digest) < rollout;
}

/**
 * Identifies one published release. An older commit or bundle that is published again gets a new
 * `minor`, and every channel counts its own.
 */
export function releaseId(release: Pick<OtaRelease, 'minor' | 'gitSha' | 'sha256'>): string {
  return `${release.minor}:${release.gitSha}:${release.sha256}`;
}

export interface SelectionInput {
  disabled: boolean;
  major: number;
  activeSha256: string | null;
  stagedTargetSha256: string | typeof OTA_EMBEDDED_TARGET | null;
  pinnedSha256: string | typeof OTA_EMBEDDED_TARGET | null;
  allowDevMenu: boolean;
  installId: string;
  blacklistedSha256s: readonly string[];
  policy: Pick<OtaPolicyPayload, 'minMajor' | 'storeUrl'> | null;
  cachedMinMajor: number;
  cachedStoreUrl: string | null;
  /** The release that is already in this store build, as in `releaseId`. */
  includedRelease: string | null;
  track: Pick<OtaTrackPayload, 'major' | 'releases' | 'lastMinor' | 'revertMandatory'> | null;
  offline: boolean;
  sha256Hex: (input: string) => string;
}

/**
 * Single source of truth for deciding what the client should do given verified
 * `policy` and `track` payloads plus persisted local state.
 */
export function selectOtaAction(input: SelectionInput): OtaCheckResult {
  if (input.disabled || input.major <= 0) {
    return { status: 'disabled' };
  }

  // 1. Store-update gate (live policy wins when fetched; offline falls back to cached minMajor).
  const effectiveMinMajor = input.policy
    ? (input.policy.minMajor ?? 0)
    : (input.offline ? input.cachedMinMajor : 0);
  const effectiveStoreUrl = input.policy
    ? input.policy.storeUrl
    : (input.cachedStoreUrl ?? undefined);

  if (effectiveMinMajor > 0 && input.major < effectiveMinMajor) {
    return {
      status: 'store-update-required',
      minMajor: effectiveMinMajor,
      ...(effectiveStoreUrl ? { storeUrl: effectiveStoreUrl } : {}),
    };
  }

  // Without a verified track (e.g. offline or 404), keep running current bundle.
  if (!input.track) {
    return { status: 'up-to-date' };
  }

  // Defensive major check (native already validates track.major === stamped.major).
  if (input.track.major !== input.major) {
    return { status: 'up-to-date' };
  }

  const blacklisted = new Set(input.blacklistedSha256s);

  // 2. Developer pin override (only when allowDevMenu === true).
  if (input.allowDevMenu && input.pinnedSha256) {
    if (input.pinnedSha256 === OTA_EMBEDDED_TARGET) {
      if (input.activeSha256 === null) {
        return { status: 'up-to-date' };
      }
      return { status: 'revert-to-embedded', mandatory: false };
    }

    const pinned = input.track.releases.find(
      (r) => r.sha256 === input.pinnedSha256 && !blacklisted.has(r.sha256),
    );
    if (pinned) {
      if (pinned.sha256 === input.activeSha256) {
        return { status: 'up-to-date' };
      }
      return {
        status: 'ota-available',
        release: toAvailableRelease(pinned, input.stagedTargetSha256),
      };
    }
    // Pinned release no longer exists on track or was blacklisted -> fall through to normal selection.
  }

  // 3. Normal selection: pick the first eligible, non-blacklisted release on the track. What this
  // device already has always counts, so a lower rollout or a new store build never sends it back.
  // Only a rollback does: the build stops counting once a release after the one in it is gone from
  // the track, because it can contain that one too.
  const { releases, lastMinor } = input.track;
  const included = releases.find(
    (release, index) =>
      releaseId(release) === input.includedRelease && index === lastMinor - release.minor,
  );
  const isForThisPhone = (release: OtaTrackRelease) =>
    !blacklisted.has(release.sha256) &&
    (release.sha256 === input.activeSha256 ||
      isReleaseEligibleForRollout(input.installId, release, input.sha256Hex));
  const selected = releases.find((release) => release === included || isForThisPhone(release));

  if (selected && selected.sha256 === input.activeSha256) {
    return { status: 'up-to-date' };
  }

  // Only the embedded bundle is left, or it is the one that has the selected release.
  if (!selected || selected === included) {
    if (input.activeSha256 === null) {
      return { status: 'up-to-date' };
    }
    return { status: 'revert-to-embedded', mandatory: Boolean(input.track.revertMandatory) };
  }

  // A phone that skips a mandatory update still has to reload for the one that replaced it.
  const current = releases.findIndex((release) =>
    input.activeSha256 === null ? release === included : release.sha256 === input.activeSha256,
  );
  const missed = input.activeSha256 === null && current === -1 ? releases : releases.slice(0, Math.max(current, 0));
  const mandatory =
    selected.mandatory ||
    missed.slice(releases.indexOf(selected)).some((release) => release.mandatory && isForThisPhone(release));

  return {
    status: 'ota-available',
    release: toAvailableRelease({ ...selected, mandatory }, input.stagedTargetSha256),
  };
}

/**
 * Whether a release staged by an earlier check is no longer what the track asks for, most likely
 * because it was rolled back. Without this it would still start on the next launch.
 */
export function isStagedTargetObsolete(
  stagedTargetSha256: string | typeof OTA_EMBEDDED_TARGET | null,
  result: OtaCheckResult,
): boolean {
  if (stagedTargetSha256 === null) return false;
  switch (result.status) {
    case 'up-to-date':
      return true;
    case 'ota-available':
      return stagedTargetSha256 !== result.release.sha256;
    case 'revert-to-embedded':
      return stagedTargetSha256 !== OTA_EMBEDDED_TARGET;
    default:
      return false;
  }
}

function toAvailableRelease(
  release: OtaTrackRelease,
  stagedTargetSha256: string | typeof OTA_EMBEDDED_TARGET | null,
) {
  return {
    version: release.version,
    major: release.major,
    minor: release.minor,
    gitSha: release.gitSha,
    sha256: release.sha256,
    size: release.size,
    mandatory: release.mandatory,
    ...(release.message !== undefined ? { message: release.message } : {}),
    alreadyStaged: stagedTargetSha256 === release.sha256,
  };
}

/** Validate basic structural invariants on a decoded JSON payload object. */
export function assertValidPayloadShape(
  raw: unknown,
  expectedKind: OtaEnvelopeKind,
): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('OTA payload must be a JSON object');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schema !== 1) {
    throw new Error(`Unsupported OTA payload schema: ${String(obj.schema)}`);
  }
  if (obj.kind !== expectedKind) {
    throw new Error(`OTA payload kind mismatch: expected "${expectedKind}", got "${String(obj.kind)}"`);
  }
  if (typeof obj.app !== 'string' || obj.app.length === 0) {
    throw new Error('OTA payload missing valid "app"');
  }
  if (obj.platform !== 'ios' && obj.platform !== 'android') {
    throw new Error(`OTA payload invalid platform: "${String(obj.platform)}"`);
  }
  if (typeof obj.revision !== 'number' || !Number.isInteger(obj.revision) || obj.revision < 1) {
    throw new Error(`OTA payload invalid revision: ${String(obj.revision)}`);
  }
  return obj;
}
