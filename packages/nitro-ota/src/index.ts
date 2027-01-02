import {
  OTA_EMBEDDED_TARGET,
  type OtaAvailableRelease,
  type OtaCheckResult,
  type OtaClient,
  type OtaDevIndexPayload,
  type OtaDevTrackOption,
  type OtaInstallReport,
  type OtaLaunchStatus,
  type OtaPolicyPayload,
  type OtaState,
  type OtaTrackPayload,
} from './core/types';
import {
  computeRolloutBucketFromSha256Hex,
  formatReleaseVersion,
  isReleaseEligibleForRollout,
  isStagedTargetObsolete,
  nextRevision,
  selectOtaAction,
} from './core/selection';

declare function require(id: string): unknown;
declare function setTimeout(callback: () => void, ms: number): unknown;

export interface NativeOtaState {
  activeSha256: string;
  activeVersion: string;
  major: number;
  fingerprint: string;
  channel: string;
  defaultChannel: string;
  allowDevMenu: boolean;
  pinnedSha256: string;
  installId: string;
  launchStatus: string;
  rolledBackSha256: string;
  rolledBackVersion: string;
  rolledBackReason: string;
  stagedTargetSha256: string;
  blacklistedSha256sJson: string;
  cachedMinMajor: number;
  cachedStoreUrl: string;
  includedRelease: string;
  lastInstallJson: string;
}

export interface NativeVerifiedFetch {
  policyJson: string;
  trackJson: string;
  offline: boolean;
  verificationError: string;
}

export interface HanzioOtaNative {
  getState(): NativeOtaState;
  markReady(): void;
  reportBootError(reason: string): void;
  fetchVerifiedManifests(): Promise<NativeVerifiedFetch>;
  downloadRelease(
    sha256: string,
    onProgress: (downloadedBytes: number, totalBytes: number) => void,
  ): Promise<boolean>;
  stageRevertToEmbedded(): void;
  clearStagedTarget(): void;
  applyStagedAndReload(): void;
  sha256Hex(input: string): string;
  fetchDevIndex(): Promise<string>;
  setDevTarget(channel: string, pinnedSha256: string): Promise<boolean>;
  resetDevTarget(): void;
}

export {
  OTA_EMBEDDED_TARGET,
  computeRolloutBucketFromSha256Hex,
  formatReleaseVersion,
  isReleaseEligibleForRollout,
  nextRevision,
  selectOtaAction,
};

export {
  checkForOtaUpdate,
  createOtaUpdater,
  formatOtaVersionSuffix,
  reportOtaBootError,
  type OtaCheckOutcome,
  type OtaPendingUpdate,
  type OtaStoreUpdateRequirement,
  type OtaUpdater,
  type OtaUpdaterOptions,
} from './updater';

export type {
  OtaAvailableRelease,
  OtaCheckResult,
  OtaClient,
  OtaDevTrackOption,
  OtaLaunchStatus,
  OtaState,
};

export type {
  OtaAppConfig,
  OtaDevIndexEntry,
  OtaDevIndexPayload,
  OtaDevIndexReleaseSummary,
  OtaDownloadProgress,
  OtaEnvelopeKind,
  OtaInstallReport,
  OtaMajorRecord,
  OtaMajorsPayload,
  OtaPayload,
  OtaPlatform,
  OtaPolicyPayload,
  OtaPrBlockReason,
  OtaPrPlatformReport,
  OtaPrPlatformStatus,
  OtaPrReport,
  OtaRelease,
  OtaReleaseAsset,
  OtaReleasePatch,
  OtaSignature,
  OtaSignedEnvelope,
  OtaStampedConfig,
  OtaTrackPayload,
} from './core/types';

/** True when running inside the Nitro native runtime (iOS/Android), false in Bun/Node tests. */
export function isNitroOtaRuntimeAvailable(): boolean {
  return typeof globalThis !== 'undefined' && 'NitroModulesProxy' in globalThis;
}

function normalizeLaunchStatus(raw: string): OtaLaunchStatus {
  if (raw === 'embedded' || raw === 'ok' || raw === 'rolled_back') return raw;
  return 'disabled';
}

function mapNativeState(raw: NativeOtaState): OtaState {
  const major = Math.floor(raw.major);
  const activeSha256 = raw.activeSha256.length > 0 ? raw.activeSha256 : null;
  const version = raw.activeVersion.length > 0 ? raw.activeVersion : major > 0 ? `${major}.0` : '0.0';
  const pinnedSha256 =
    raw.pinnedSha256 === OTA_EMBEDDED_TARGET
      ? OTA_EMBEDDED_TARGET
      : raw.pinnedSha256.length > 0
        ? raw.pinnedSha256
        : null;
  const stagedTargetSha256 =
    raw.stagedTargetSha256 === OTA_EMBEDDED_TARGET
      ? OTA_EMBEDDED_TARGET
      : raw.stagedTargetSha256.length > 0
        ? raw.stagedTargetSha256
        : null;

  return {
    version,
    major,
    activeSha256,
    fingerprint: raw.fingerprint,
    channel: raw.channel,
    defaultChannel: raw.defaultChannel,
    allowDevMenu: raw.allowDevMenu,
    pinnedSha256,
    installId: raw.installId,
    launchStatus: normalizeLaunchStatus(raw.launchStatus),
    rolledBackSha256: raw.rolledBackSha256.length > 0 ? raw.rolledBackSha256 : null,
    rolledBackVersion: raw.rolledBackVersion.length > 0 ? raw.rolledBackVersion : null,
    rolledBackReason: raw.rolledBackReason && raw.rolledBackReason.length > 0 ? raw.rolledBackReason : null,
    stagedTargetSha256,
    lastInstall: parseInstallReport(raw.lastInstallJson),
  };
}

function parseInstallReport(json: string): OtaInstallReport | null {
  try {
    return JSON.parse(json) as OtaInstallReport;
  } catch {
    return null; // nothing downloaded yet
  }
}

function parseBlacklisted(json: string): string[] {
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Half a second later. The first screen can still fail right after the app calls `markReady()`, in
 * another effect or once it shows saved data, and that error has to come first. These are several
 * short waits because each one lets everything in the queue go ahead, so a busy phone waits longer.
 */
function whenSettled(callback: () => void, waits = 5): void {
  setTimeout(() => (waits > 1 ? whenSettled(callback, waits - 1) : callback()), 100);
}

/** Wrap a `HanzioOtaNative` binding into an `OtaClient` (exported for tests). */
export function wrapNativeOta(native: HanzioOtaNative): OtaClient {
  return {
    getState() {
      return mapNativeState(native.getState());
    },

    markReady() {
      whenSettled(() => native.markReady());
    },

    reportBootError(reason: string) {
      native.reportBootError(reason);
    },

    async check(): Promise<OtaCheckResult> {
      const rawBefore = native.getState();
      const stateBefore = mapNativeState(rawBefore);
      if (stateBefore.launchStatus === 'disabled' || stateBefore.major <= 0) {
        return { status: 'disabled' };
      }

      const fetched = await native.fetchVerifiedManifests();
      if (fetched.verificationError.length > 0) {
        throw new Error(fetched.verificationError);
      }

      const policy =
        fetched.policyJson.length > 0
          ? (JSON.parse(fetched.policyJson) as OtaPolicyPayload)
          : null;
      const track =
        fetched.trackJson.length > 0
          ? (JSON.parse(fetched.trackJson) as OtaTrackPayload)
          : null;

      const rawAfter = native.getState();
      const stateAfter = mapNativeState(rawAfter);

      const result = selectOtaAction({
        disabled: stateAfter.launchStatus === 'disabled' || stateAfter.major <= 0,
        major: stateAfter.major,
        activeSha256: stateAfter.activeSha256,
        stagedTargetSha256: stateAfter.stagedTargetSha256,
        pinnedSha256: stateAfter.pinnedSha256,
        allowDevMenu: stateAfter.allowDevMenu,
        installId: stateAfter.installId,
        blacklistedSha256s: parseBlacklisted(rawAfter.blacklistedSha256sJson),
        policy,
        cachedMinMajor: Math.floor(rawAfter.cachedMinMajor),
        cachedStoreUrl: rawAfter.cachedStoreUrl.length > 0 ? rawAfter.cachedStoreUrl : null,
        includedRelease: rawAfter.includedRelease.length > 0 ? rawAfter.includedRelease : null,
        track,
        offline: fetched.offline,
        sha256Hex: (input) => native.sha256Hex(input),
      });
      // Only a verified track can withdraw a release. Offline, the staged one stays.
      if (track && isStagedTargetObsolete(stateAfter.stagedTargetSha256, result)) {
        native.clearStagedTarget();
      }
      return result;
    },

    async download(sha256, onProgress): Promise<boolean> {
      return native.downloadRelease(sha256, (downloadedBytes, totalBytes) =>
        onProgress?.({ downloadedBytes, totalBytes }),
      );
    },

    stageRevertToEmbedded() {
      native.stageRevertToEmbedded();
    },

    reload() {
      native.applyStagedAndReload();
    },

    async listDevTargets(): Promise<OtaDevTrackOption[]> {
      const state = mapNativeState(native.getState());
      if (!state.allowDevMenu) {
        throw new Error('Dev menu is disabled on this build.');
      }
      const rawJson = await native.fetchDevIndex();
      const index = JSON.parse(rawJson) as OtaDevIndexPayload;
      return index.tracks.map((entry) => ({
        channel: entry.channel,
        fingerprint: entry.fingerprint,
        major: entry.major,
        compatible: entry.fingerprint === state.fingerprint,
        releases: entry.releases,
      }));
    },

    async selectDevTarget(
      channel: string,
      target: string | typeof OTA_EMBEDDED_TARGET | 'latest',
    ): Promise<void> {
      const pinned = target === 'latest' ? '' : target;
      await native.setDevTarget(channel, pinned);
    },

    resetDevTarget() {
      native.resetDevTarget();
    },
  };
}

/** Create a Bun-test-safe disabled/mock OTA client (safe without native Nitro binaries). */
export function createMockOta(overrides: Partial<OtaClient> = {}): OtaClient {
  const defaultState: OtaState = {
    version: '0.0',
    major: 0,
    activeSha256: null,
    fingerprint: '',
    channel: '',
    defaultChannel: '',
    allowDevMenu: false,
    pinnedSha256: null,
    installId: 'mock-install-id',
    launchStatus: 'disabled',
    rolledBackSha256: null,
    rolledBackVersion: null,
    rolledBackReason: null,
    stagedTargetSha256: null,
    lastInstall: null,
  };

  return {
    getState: () => defaultState,
    markReady: () => {},
    reportBootError: () => {},
    check: async () => ({ status: 'disabled' }),
    download: async () => false,
    stageRevertToEmbedded: () => {},
    reload: () => {},
    listDevTargets: async () => [],
    selectDevTarget: async () => {},
    resetDevTarget: () => {},
    ...overrides,
  };
}

let cachedDefaultClient: OtaClient | null = null;
let clientOverride: OtaClient | null = null;

function resolveDefaultClient(): OtaClient {
  if (cachedDefaultClient) return cachedDefaultClient;
  if (isNitroOtaRuntimeAvailable()) {
    try {
      const mod = require('#nitro/HanzioOta') as { HanzioOta: new () => HanzioOtaNative };
      cachedDefaultClient = wrapNativeOta(new mod.HanzioOta());
      return cachedDefaultClient;
    } catch {
      // Fall back to disabled mock when native module is unavailable.
    }
  }
  cachedDefaultClient = createMockOta();
  return cachedDefaultClient;
}

export function getOta(): OtaClient {
  return clientOverride ?? resolveDefaultClient();
}

/** Override the OTA client (primarily for unit tests). */
export function setOtaClient(override: Partial<OtaClient>): void {
  clientOverride = createMockOta(override);
}

/** Reset any test override and re-resolve the default client. */
export function resetOtaClient(): void {
  clientOverride = null;
  cachedDefaultClient = null;
}
