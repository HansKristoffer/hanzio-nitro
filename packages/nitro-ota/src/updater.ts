import {
  OTA_EMBEDDED_TARGET,
  type OtaClient,
  type OtaDownloadProgress,
  type OtaState,
} from './core/types';

export interface OtaStoreUpdateRequirement {
  minMajor: number;
  storeUrl: string | null;
}

export type OtaPendingUpdate =
  | { kind: 'ota'; version: string; sha256: string }
  | { kind: 'revert-to-embedded' };

export type OtaCheckOutcome =
  | { kind: 'none' }
  | { kind: 'reloading' }
  | { kind: 'store-update-required'; minMajor: number; storeUrl: string | null }
  | { kind: 'update-ready'; update: OtaPendingUpdate; alreadyStaged: boolean };

/**
 * Formats an OTA version suffix for a Settings / About version string.
 * Returns an empty string on debug or unstamped builds (`launchStatus === 'disabled'`).
 */
export function formatOtaVersionSuffix(state: OtaState): string {
  if (state.launchStatus === 'disabled' || state.major <= 0) return '';
  const showChannel =
    Boolean(state.channel) &&
    state.channel !== state.defaultChannel &&
    !state.version.includes(`.${state.channel}.`);
  const channelSuffix = showChannel ? ` · ${state.channel}` : '';
  if (state.activeSha256) {
    return ` · OTA ${state.version}${channelSuffix}`;
  }
  return ` · ${state.version} embedded${channelSuffix}`;
}

/**
 * Forwards an uncaught ErrorBoundary error to `ota.reportBootError(...)` without
 * ever throwing from the boundary handler.
 */
export function reportOtaBootError(error: unknown, ota: OtaClient): void {
  try {
    const message = error instanceof Error ? error.message : String(error);
    ota.reportBootError(message);
  } catch {
    // Never throw inside an ErrorBoundary callback.
  }
}

/**
 * Runs one OTA check and downloads/stages any eligible update.
 * Mandatory updates reload immediately; optional ones resolve to `update-ready`.
 */
export async function checkForOtaUpdate(
  ota: OtaClient,
  onProgress?: (progress: OtaDownloadProgress) => void,
): Promise<OtaCheckOutcome> {
  const result = await ota.check();
  switch (result.status) {
    case 'store-update-required':
      return {
        kind: 'store-update-required',
        minMajor: result.minMajor,
        storeUrl: result.storeUrl ?? null,
      };
    case 'ota-available': {
      if (!result.release.alreadyStaged) {
        const downloaded = await ota.download(result.release.sha256, onProgress);
        if (!downloaded) return { kind: 'none' };
      }
      if (result.release.mandatory) {
        ota.reload();
        return { kind: 'reloading' };
      }
      return {
        kind: 'update-ready',
        update: {
          kind: 'ota',
          version: result.release.version,
          sha256: result.release.sha256,
        },
        alreadyStaged: result.release.alreadyStaged,
      };
    }
    case 'revert-to-embedded': {
      ota.stageRevertToEmbedded();
      if (result.mandatory) {
        ota.reload();
        return { kind: 'reloading' };
      }
      return {
        kind: 'update-ready',
        update: { kind: 'revert-to-embedded' },
        alreadyStaged: false,
      };
    }
    case 'up-to-date':
    case 'disabled':
      return { kind: 'none' };
  }
}

export interface OtaUpdaterOptions {
  /** OTA client to use (pass `getOta()`). */
  ota: OtaClient;
  /** Minimum ms between non-forced checks (default `30_000`). */
  recheckIntervalMs?: number;
  /** Called once per staged release when an optional update is ready to reload. */
  onUpdateReady?: (reload: () => void, update: OtaPendingUpdate) => void;
  /** Called whenever a forced store update requirement appears or clears. */
  onStoreUpdateChange?: (requirement: OtaStoreUpdateRequirement | null) => void;
  /** Called while an update downloads, at most about a hundred times. */
  onDownloadProgress?: (progress: OtaDownloadProgress) => void;
  /** Called when a check or download fails (network/verification error). */
  onError?: (error: unknown) => void;
  /** Clock override for tests. */
  now?: () => number;
}

export interface OtaUpdater {
  /**
   * Trigger an OTA check (`force = true` bypasses `recheckIntervalMs`). While one is running, every
   * caller gets the outcome of that one.
   */
  check(force?: boolean): Promise<OtaCheckOutcome | null>;
  /** Apply the staged update and reload immediately. */
  reload(): void;
  /** Latest forced store update requirement, if any. */
  getStoreUpdate(): OtaStoreUpdateRequirement | null;
  /** Latest staged optional update, if any. */
  getPendingUpdate(): OtaPendingUpdate | null;
}

function pendingUpdateKey(update: OtaPendingUpdate): string {
  return update.kind === 'ota' ? update.sha256 : OTA_EMBEDDED_TARGET;
}

/**
 * Pure-TS OTA update coordinator with in-flight deduplication, foreground
 * cooldown, and per-release prompt deduplication.
 */
export function createOtaUpdater(options: OtaUpdaterOptions): OtaUpdater {
  const recheckIntervalMs = options.recheckIntervalMs ?? 30_000;
  const now = options.now ?? (() => Date.now());

  let inFlight: Promise<OtaCheckOutcome | null> | null = null;
  let lastCheckAt = -Infinity;
  let promptedKey: string | null = null;
  let storeUpdate: OtaStoreUpdateRequirement | null = null;
  let pendingUpdate: OtaPendingUpdate | null = null;

  const setStoreUpdate = (next: OtaStoreUpdateRequirement | null) => {
    const same =
      storeUpdate?.minMajor === next?.minMajor &&
      storeUpdate?.storeUrl === next?.storeUrl;
    if (same) return;
    storeUpdate = next;
    options.onStoreUpdateChange?.(next);
  };

  const run = async (): Promise<OtaCheckOutcome | null> => {
    try {
      const outcome = await checkForOtaUpdate(options.ota, options.onDownloadProgress);
      if (outcome.kind === 'store-update-required') {
        setStoreUpdate({ minMajor: outcome.minMajor, storeUrl: outcome.storeUrl });
        return outcome;
      }
      setStoreUpdate(null);
      if (outcome.kind === 'update-ready') {
        pendingUpdate = outcome.update;
        const key = pendingUpdateKey(outcome.update);
        if (promptedKey !== key) {
          promptedKey = key;
          options.onUpdateReady?.(() => options.ota.reload(), outcome.update);
        }
      } else if (pendingUpdate && options.ota.getState().stagedTargetSha256 !== pendingUpdateKey(pendingUpdate)) {
        // Withdrawn. Without a connection it is still staged, and stays ready.
        pendingUpdate = null;
        promptedKey = null;
      }
      return outcome;
    } catch (error) {
      // The next time the app is opened may have a better connection, so that one doesn't wait.
      lastCheckAt = -Infinity;
      options.onError?.(error);
      return null;
    } finally {
      inFlight = null;
    }
  };

  return {
    async check(force = false): Promise<OtaCheckOutcome | null> {
      const state = options.ota.getState();
      if (state.launchStatus === 'disabled' || state.major <= 0) {
        return { kind: 'none' };
      }
      if (inFlight) return inFlight;

      const timestamp = now();
      if (!force && timestamp - lastCheckAt < recheckIntervalMs) {
        return null;
      }
      lastCheckAt = timestamp;
      inFlight = run();
      return inFlight;
    },

    reload() {
      options.ota.reload();
    },

    getStoreUpdate() {
      return storeUpdate;
    },

    getPendingUpdate() {
      return pendingUpdate;
    },
  };
}
