import { Android, iOS, type HybridObject } from 'nitro-core';

export * from '#nitro/HanzioOta';

export interface NativeOtaState {
  /** Active OTA bundle sha256, or empty string when running embedded "<major>.0". */
  activeSha256: string;
  /** Display version for activeSha256 (e.g. "2.1" or "1.pr-102.1"), or empty string when embedded. */
  activeVersion: string;
  /** Embedded native major version (0 when disabled/unstamped). */
  major: number;
  /** Embedded native fingerprint from hanzio-ota.json (empty string when disabled). */
  fingerprint: string;
  /** Effective OTA channel (default channel, or dev override when allowDevMenu is true). */
  channel: string;
  /** Default channel baked into hanzio-ota.json. */
  defaultChannel: string;
  /** Whether this binary allows dev channel/release switching. */
  allowDevMenu: boolean;
  /** Pinned bundle sha256 when dev override is active, '__embedded__', or empty string (latest). */
  pinnedSha256: string;
  /** Persistent per-install UUID stored in no-backup state.json. */
  installId: string;
  /** 'disabled' | 'embedded' | 'ok' | 'rolled_back' */
  launchStatus: string;
  /** Bundle sha256 that triggered rollback, or empty string. */
  rolledBackSha256: string;
  /** Display version of rolledBackSha256, or empty string. */
  rolledBackVersion: string;
  /** Reason reported for the rollback (e.g. "boot_watchdog_timeout" or JS ErrorBoundary message), or empty string. */
  rolledBackReason: string;
  /** Staged next-launch target: bundle sha256, '__embedded__', or empty string. */
  stagedTargetSha256: string;
  /** Bundle sha256 hashes this phone skips (JSON string array): rolled back, or a wrong download today. */
  blacklistedSha256sJson: string;
  /** Offline-cached minMajor (0 when none). */
  cachedMinMajor: number;
  /** Offline-cached storeUrl paired with cachedMinMajor (empty string when none). */
  cachedStoreUrl: string;
  /** Release this build already contains, from hanzio-ota.json (empty string when none). */
  includedRelease: string;
  /** OtaInstallReport JSON of the last download, or an empty string. */
  lastInstallJson: string;
}

export interface NativeVerifiedFetch {
  /** Verified decoded OtaPolicyPayload JSON string, or empty string on network failure / 404. */
  policyJson: string;
  /** Verified decoded OtaTrackPayload JSON string, or empty string on network failure / 404. */
  trackJson: string;
  /** True when at least one network fetch failed (allows TS to fall back to cachedMinMajor). */
  offline: boolean;
  /** Empty string when valid, or human-readable error reason when verification failed. */
  verificationError: string;
}

@iOS({ language: 'swift', implementation: { className: 'HybridHanzioOta' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioOta' } })
export declare class HanzioOta extends HybridObject {
  public constructor();
  getState(): NativeOtaState;
  markReady(): void;
  reportBootError(reason: string): void;
  fetchVerifiedManifests(): Promise<NativeVerifiedFetch>;
  /** `onProgress` gets bytes, not a percentage. The total can grow when a patch doesn't work. */
  downloadRelease(
    sha256: string,
    onProgress: (downloadedBytes: number, totalBytes: number) => void,
  ): Promise<boolean>;
  stageRevertToEmbedded(): void;
  /** Forgets the bundle that would start next, so the active one stays. */
  clearStagedTarget(): void;
  applyStagedAndReload(): void;
  sha256Hex(input: string): string;
  fetchDevIndex(): Promise<string>;
  setDevTarget(channel: string, pinnedSha256: string): Promise<boolean>;
  resetDevTarget(): void;
}
