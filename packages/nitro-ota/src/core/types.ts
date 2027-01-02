export type OtaPlatform = 'ios' | 'android';

export type OtaEnvelopeKind = 'majors' | 'policy' | 'track' | 'dev-index';

export type OtaLaunchStatus = 'disabled' | 'embedded' | 'ok' | 'rolled_back';

export const OTA_EMBEDDED_TARGET = '__embedded__' as const;

export interface OtaAppConfig {
  /** Slug prefix inside the consumer's R2/S3 bucket, e.g. "lasauna" or "geysier". */
  app: string;
  /** Public HTTPS base URL fronting the bucket, e.g. "https://ota.example.com". */
  baseUrl: string;
  /** Protected production channel name (default "production"); stamp refuses --allow-dev-menu here. */
  productionChannel: string;
  /** Default channel for CLI commands (defaults to productionChannel). */
  channel: string;
  /** Starting major for brand-new repos (default 1; set e.g. 2 if store already shipped 1.x). */
  initialMajor?: number;
  /** Bump to force a new native Major even when no native files changed (default 1, hashed into fingerprint). */
  nativeEpoch?: number;
  /** Trusted production/staging ECDSA P-256 SPKI DER base64 public keys keyed by keyId. */
  publicKeys: Record<string, string>;
  /** Key IDs used to sign production/staging manifests (list [oldKeyId, newKeyId] during rotation). */
  signingKeyIds: string[];
  /** Optional separate ECDSA P-256 public keys for pr-* previews (embedded ONLY with --allow-dev-menu). */
  previewPublicKeys?: Record<string, string>;
  /** Key IDs used to sign pr-* preview tracks. */
  previewSigningKeyIds?: string[];
  /** Foreground watchdog timeout in ms for unconfirmed OTAs (default 10000). */
  bootWatchdogMs?: number;
  /** Declarative store policy (synced to <channel>/policy.json from main only). */
  policy: {
    ios: { minMajor?: number; storeUrl?: string };
    android: { minMajor?: number; storeUrl?: string };
  };
  /** Optional extra glob patterns folded into the native fingerprint. */
  extraFingerprintPaths?: string[];
  /** Optional glob patterns ignored from native project trees. */
  ignoreFingerprintPaths?: string[];
}

export interface OtaStampedConfig {
  schema: 1;
  app: string;
  baseUrl: string;
  channel: string;
  platform: OtaPlatform;
  /** Globally reserved native major (1, 2, 3, ...) from majors.json. Store version is "<major>.0". */
  major: number;
  fingerprint: string;
  /** Unique native build stamp ("<gitSha>:<isoTimestamp>") so build-number re-uploads reset stale OTAs. */
  buildId: string;
  /** Newest release on this channel whose commit this build already contains, as in `releaseId`. */
  includedRelease?: string;
  /**
   * Names of the images and fonts inside this build. NitroUI names them after their content and uses
   * these before the ones of an update, so a phone never has to download them.
   */
  embeddedAssets: string[];
  /** True only on staging/internal builds (--allow-dev-menu); hard-refused on productionChannel. */
  allowDevMenu: boolean;
  /** Production/staging trusted public keys. */
  publicKeys: Record<string, string>;
  /** Populated ONLY when allowDevMenu === true; accepted ONLY on non-default channels (e.g. pr-*). */
  previewPublicKeys?: Record<string, string>;
  bootWatchdogMs: number;
}

export interface OtaSignature {
  keyId: string;
  /** Base64-encoded ASN.1 DER ECDSA-P256-SHA256 signature over decoded raw UTF-8 payload bytes. */
  signature: string;
}

export interface OtaSignedEnvelope {
  /** Base64-encoded UTF-8 JSON bytes of the payload. */
  payload: string;
  /** One or more signatures over the exact decoded raw UTF-8 payload bytes. */
  signatures: OtaSignature[];
}

export interface OtaMajorRecord {
  major: number;
  fingerprint: string;
  nativeGitSha: string;
  reservedAt: string;
  /** The bundle of the commit that reserved it, which the store build contains. Patches start from it. */
  bundleSha256: string;
  /** Per-source native fingerprint hashes stored once so pr-report diffs changed inputs without re-bundling base. */
  fingerprintSources: Record<string, string>;
}

export interface OtaMajorsPayload {
  schema: 1;
  kind: 'majors';
  app: string;
  platform: OtaPlatform;
  revision: number;
  latestMajor: number;
  /** Map of fingerprint hex -> globally unique OtaMajorRecord (shared across production, staging, pr-*). */
  byFingerprint: Record<string, OtaMajorRecord>;
}

export interface OtaPolicyPayload {
  schema: 1;
  kind: 'policy';
  app: string;
  channel: string;
  platform: OtaPlatform;
  /** Strictly increasing positive integer: max(prev + 1, epochSeconds). */
  revision: number;
  /** Minimum native major allowed to run (e.g. 2 forces all 1.x binaries to update from storeUrl). */
  minMajor?: number;
  storeUrl?: string;
}

export interface OtaReleaseAsset {
  kind: 'image' | 'font';
  /** NitroUI content-hashed resource name (e.g. "nitro_image_<hash>", "nitro_webp_<hash>", "nitro_font_<hash>"). */
  name: string;
  /** Logical scale factor (1, 2, or 3) for bitmap images; omitted for fonts. */
  scale?: number;
  /** Lowercase hex SHA-256 of the raw uncompressed asset bytes. */
  sha256: string;
  /** Exact uncompressed byte length. */
  size: number;
}

export interface OtaReleasePatch {
  /** SHA-256 of the bundle this patch applies to. */
  fromSha256: string;
  /** SHA-256 of the patch itself, in NitroUI's `NOTAPAT1` format. */
  sha256: string;
  size: number;
  /** The patch itself in base64, when it is so small that a second request isn't worth it. */
  data?: string;
}

/**
 * Names its files only by hash. Phones find them below `baseUrl`, in the folder of the channel, with
 * the key functions of `cli/config.ts`.
 */
export interface OtaRelease {
  /** Display version: "<major>.<minor>" on release channels or "<major>.<channel>.<minor>" on previews. */
  version: string;
  major: number;
  minor: number;
  /** Full 40-char git commit SHA that produced this bundle (enforces fast-forward ancestry on release channels). */
  gitSha: string;
  /** Lowercase hex SHA-256 of the .hbc file bytes — canonical unique bundle identifier across all channels. */
  sha256: string;
  /** Exact byte length of the .hbc file. The download is smaller, because it is stored with gzip. */
  size: number;
  /** Optional percentage of devices eligible (integer 0..100, default 100). */
  rollout?: number;
  /** If true, app downloads and reloads immediately instead of waiting for next cold start. */
  mandatory: boolean;
  /** Optional human-readable release note / commit subject. */
  message?: string;
  /** ISO-8601 UTC timestamp. */
  publishedAt: string;
  /** Optional OTA bitmap images & fonts served via NitroUI's OTAAssetRegistry. */
  assets?: OtaReleaseAsset[];
  /** Small downloads for phones on a recent update or on the store build. The others need the bundle. */
  patches?: OtaReleasePatch[];
}

/** A release in the signed file: `assets` are positions in the list of the track. */
export type OtaTrackRelease = Omit<OtaRelease, 'assets'> & { assets?: number[] };

export interface OtaTrackPayload {
  schema: 1;
  kind: 'track';
  app: string;
  channel: string;
  platform: OtaPlatform;
  fingerprint: string;
  /** Globally reserved major from majors.json; native verifies track.major === stamped.major. */
  major: number;
  /** Monotonic highest minor ever issued on this track (rollback + republish never reuses a minor). */
  lastMinor: number;
  /** Strictly increasing positive integer: max(prev + 1, epochSeconds). */
  revision: number;
  /** Ordered newest-first, capped at max 10 entries. Empty array means embedded "<major>.0" only. */
  releases: OtaTrackRelease[];
  /** Every image and font of `releases` once, because most of them are in all ten. */
  assets?: OtaReleaseAsset[];
  /** When true and `releases` is empty, clients revert to the embedded bundle and reload immediately. */
  revertMandatory?: boolean;
}

export interface OtaDevIndexReleaseSummary {
  version: string;
  sha256: string;
  minor: number;
  message?: string;
  publishedAt: string;
}

export interface OtaDevIndexEntry {
  channel: string;
  fingerprint: string;
  major: number;
  releases: OtaDevIndexReleaseSummary[];
}

export interface OtaDevIndexPayload {
  schema: 1;
  kind: 'dev-index';
  app: string;
  platform: OtaPlatform;
  revision: number;
  tracks: OtaDevIndexEntry[];
}

export type OtaPayload =
  | OtaMajorsPayload
  | OtaPolicyPayload
  | OtaTrackPayload
  | OtaDevIndexPayload;

/** How the last download of an update went. An update that was on the phone already has no report. */
export interface OtaInstallReport {
  sha256: string;
  version: string;
  outcome: 'staged' | 'failed';
  /** `assets` when only images and fonts were missing. */
  method: 'patch' | 'full' | 'assets';
  /** Installed by the check that runs without JavaScript after a crash. */
  afterCrash: boolean;
  downloadedBytes: number;
  durationMs: number;
  finishedAtMs: number;
  error?: string;
}

export interface OtaDownloadProgress {
  downloadedBytes: number;
  /** Grows when a patch doesn't work and the whole bundle is needed after all. */
  totalBytes: number;
}

export interface OtaState {
  /** Running display version: e.g. "2.0" (embedded), "2.1" (OTA), or "2.pr-102.1" (PR preview). */
  version: string;
  major: number;
  activeSha256: string | null;
  fingerprint: string;
  channel: string;
  defaultChannel: string;
  allowDevMenu: boolean;
  pinnedSha256: string | typeof OTA_EMBEDDED_TARGET | null;
  installId: string;
  launchStatus: OtaLaunchStatus;
  rolledBackSha256: string | null;
  rolledBackVersion: string | null;
  rolledBackReason: string | null;
  stagedTargetSha256: string | typeof OTA_EMBEDDED_TARGET | null;
  lastInstall: OtaInstallReport | null;
}

export interface OtaAvailableRelease {
  version: string;
  major: number;
  minor: number;
  gitSha: string;
  sha256: string;
  size: number;
  mandatory: boolean;
  message?: string;
  alreadyStaged: boolean;
}

export type OtaCheckResult =
  | { status: 'disabled' }
  | { status: 'up-to-date' }
  | { status: 'store-update-required'; minMajor: number; storeUrl?: string }
  | { status: 'ota-available'; release: OtaAvailableRelease }
  | { status: 'revert-to-embedded'; mandatory: boolean };

export interface OtaDevTrackOption {
  channel: string;
  fingerprint: string;
  major: number;
  /** True iff fingerprint matches this binary's native fingerprint. */
  compatible: boolean;
  releases: OtaDevIndexReleaseSummary[];
}

export interface OtaClient {
  getState(): OtaState;
  markReady(): void;
  reportBootError(reason: string): void;
  check(): Promise<OtaCheckResult>;
  download(sha256: string, onProgress?: (progress: OtaDownloadProgress) => void): Promise<boolean>;
  stageRevertToEmbedded(): void;
  reload(): void;
  listDevTargets(): Promise<OtaDevTrackOption[]>;
  selectDevTarget(channel: string, target: string | typeof OTA_EMBEDDED_TARGET | 'latest'): Promise<void>;
  resetDevTarget(): void;
}

export type OtaPrPlatformStatus = 'none' | 'minor' | 'major' | 'blocked' | 'failed';

export type OtaPrBlockReason =
  | 'behind-live-ota'
  | 'native-on-ota-only'
  | 'reverted-to-older-major'
  | 'retired-major'
  | 'shallow-git-history'
  | 'bundle-or-config-error'
  | 'manifest-fetch-error';

export interface OtaPrPlatformReport {
  platform: OtaPlatform;
  status: OtaPrPlatformStatus;
  fingerprint?: string;
  major?: number;
  nextVersion?: string;
  currentVersion?: string;
  changedNativeInputs?: string[];
  blockReason?: OtaPrBlockReason;
  explanation: string;
  previewChannel?: string;
  previewUrl?: string;
}

export interface OtaPrReport {
  outcome: 'pass' | 'fail';
  marker: '<!-- nitro-ota-status -->';
  platforms: OtaPrPlatformReport[];
  markdown: string;
}
