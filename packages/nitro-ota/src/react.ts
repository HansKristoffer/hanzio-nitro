import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createOtaUpdater,
  getOta,
  OTA_EMBEDDED_TARGET,
  type OtaClient,
  type OtaDevTrackOption,
  type OtaDownloadProgress,
  type OtaPendingUpdate,
  type OtaState,
  type OtaStoreUpdateRequirement,
  type OtaUpdater,
} from './index';

export interface UseOtaUpdatesOptions {
  /** Override the OTA client (defaults to `getOta()`). */
  ota?: OtaClient;
  /** Called once on mount when OTA is active (ideal for PostHog `ota_boot` telemetry). */
  onBoot?: (state: OtaState) => void;
  /** Called once per staged release when an optional update is ready to reload. */
  onUpdateReady?: (reload: () => void, update: OtaPendingUpdate) => void;
  /** Called while an update downloads, at most about a hundred times. */
  onDownloadProgress?: (progress: OtaDownloadProgress) => void;
  /** Called when an OTA check or download fails. */
  onError?: (error: unknown) => void;
  /** Optional gate awaited before the initial launch check (e.g. wait for first paint). */
  beforeInitialCheck?: () => Promise<void> | void;
  /** Optional foreground subscription (e.g. `subscribeAppState` from `@hanskristoffer/nitro-device`). */
  subscribeForeground?: (onForeground: () => void) => () => void;
  /** Minimum ms between foreground rechecks (default `30_000`). */
  recheckIntervalMs?: number;
}

export interface UseOtaUpdatesResult {
  /** Initial OTA state captured on mount. */
  state: OtaState;
  /** Present when `policy.<platform>.minMajor` exceeds this build's major. */
  storeUpdate: OtaStoreUpdateRequirement | null;
  /** Present when an optional update or revert has been downloaded/staged. */
  pendingUpdate: OtaPendingUpdate | null;
  /** Manually trigger an immediate OTA check, bypassing `recheckIntervalMs`. */
  checkNow: () => Promise<void>;
  /** Apply the staged update and reload immediately. */
  reload: () => void;
}

/**
 * Confirms the current OTA boot (`markReady()`), reports boot state, and checks
 * for OTA and forced store updates on launch and foreground return.
 */
export function useOtaUpdates(options: UseOtaUpdatesOptions = {}): UseOtaUpdatesResult {
  const ota = options.ota ?? getOta();
  const [state] = useState<OtaState>(() => ota.getState());
  const [storeUpdate, setStoreUpdate] = useState<OtaStoreUpdateRequirement | null>(null);
  const [pendingUpdate, setPendingUpdate] = useState<OtaPendingUpdate | null>(null);

  const onBootRef = useRef(options.onBoot);
  onBootRef.current = options.onBoot;
  const onUpdateReadyRef = useRef(options.onUpdateReady);
  onUpdateReadyRef.current = options.onUpdateReady;
  const onDownloadProgressRef = useRef(options.onDownloadProgress);
  onDownloadProgressRef.current = options.onDownloadProgress;
  const onErrorRef = useRef(options.onError);
  onErrorRef.current = options.onError;
  const beforeInitialCheckRef = useRef(options.beforeInitialCheck);
  beforeInitialCheckRef.current = options.beforeInitialCheck;
  const subscribeForegroundRef = useRef(options.subscribeForeground);
  subscribeForegroundRef.current = options.subscribeForeground;

  const updaterRef = useRef<OtaUpdater | null>(null);
  if (!updaterRef.current) {
    updaterRef.current = createOtaUpdater({
      ota,
      recheckIntervalMs: options.recheckIntervalMs,
      onStoreUpdateChange: (next) => setStoreUpdate(next),
      onUpdateReady: (reload, update) => {
        setPendingUpdate(update);
        onUpdateReadyRef.current?.(reload, update);
      },
      onDownloadProgress: (progress) => onDownloadProgressRef.current?.(progress),
      onError: (err) => onErrorRef.current?.(err),
    });
  }

  const checkNow = useCallback(async () => {
    const outcome = await updaterRef.current?.check(true);
    if (outcome?.kind === 'none') {
      setPendingUpdate(null);
    }
  }, []);

  const reload = useCallback(() => {
    ota.reload();
  }, [ota]);

  useEffect(() => {
    ota.markReady();

    const bootState = ota.getState();
    if (bootState.launchStatus !== 'disabled' && bootState.major > 0) {
      onBootRef.current?.(bootState);
    }

    let cancelled = false;
    const runInitial = async () => {
      try {
        await beforeInitialCheckRef.current?.();
      } catch {
        // Proceed with check even if gate fails.
      }
      if (!cancelled) {
        const outcome = await updaterRef.current?.check(true);
        if (!cancelled && outcome?.kind === 'none') {
          setPendingUpdate(null);
        }
      }
    };
    void runInitial();

    const unsubscribe = subscribeForegroundRef.current?.(() => {
      void updaterRef.current?.check(false);
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [ota]);

  return { state, storeUpdate, pendingUpdate, checkNow, reload };
}

export interface UseOtaDevMenuOptions {
  /** Override the OTA client (defaults to `getOta()`). */
  ota?: OtaClient;
  /** Called when loading targets or switching builds fails. */
  onError?: (error: unknown) => void;
}

export interface UseOtaDevMenuResult {
  /** True only on non-production builds stamped with `--allow-dev-menu`. */
  enabled: boolean;
  /** Current OTA state. */
  state: OtaState;
  /** Tracks compatible with this binary's native fingerprint, or `null` before first load. */
  tracks: OtaDevTrackOption[] | null;
  /** All tracks returned by `dev-index.json` (including other majors), or `null` before first load. */
  allTracks: OtaDevTrackOption[] | null;
  /** True while `loadTargets()` is fetching `dev-index.json`. */
  loading: boolean;
  /** Identifier of the currently switching target (e.g. `"pr-42:latest"`), or `null`. */
  busyKey: string | null;
  /** Last error from loading or switching targets, if any. */
  error: unknown;
  /** Fetch and refresh available tracks from `dev-index.json`. */
  loadTargets: () => Promise<void>;
  /** Switch to a channel + target (`'latest'`, specific `sha256`, or `OTA_EMBEDDED_TARGET`) and reload. */
  selectTarget: (
    channel: string,
    target: string | typeof OTA_EMBEDDED_TARGET | 'latest',
    busyKey?: string,
  ) => Promise<void>;
  /** Reset back to the build's default channel and embedded bundle, then reload. */
  resetTarget: () => void;
}

/**
 * State hook for a staging/internal OTA channel & release switcher UI.
 * Safe to call unconditionally — `enabled` is `false` on production builds.
 */
export function useOtaDevMenu(options: UseOtaDevMenuOptions = {}): UseOtaDevMenuResult {
  const ota = options.ota ?? getOta();
  const [state] = useState<OtaState>(() => ota.getState());
  const [allTracks, setAllTracks] = useState<OtaDevTrackOption[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const onErrorRef = useRef(options.onError);
  onErrorRef.current = options.onError;

  const loadTargets = useCallback(async () => {
    if (!state.allowDevMenu) return;
    setLoading(true);
    setError(null);
    try {
      const next = await ota.listDevTargets();
      setAllTracks(next);
    } catch (err) {
      setError(err);
      onErrorRef.current?.(err);
    } finally {
      setLoading(false);
    }
  }, [ota, state.allowDevMenu]);

  const selectTarget = useCallback(
    async (
      channel: string,
      target: string | typeof OTA_EMBEDDED_TARGET | 'latest',
      key = `${channel}:${target}`,
    ) => {
      if (!state.allowDevMenu) return;
      setBusyKey(key);
      setError(null);
      try {
        await ota.selectDevTarget(channel, target);
      } catch (err) {
        setError(err);
        onErrorRef.current?.(err);
      } finally {
        setBusyKey(null);
      }
    },
    [ota, state.allowDevMenu],
  );

  const resetTarget = useCallback(() => {
    if (!state.allowDevMenu) return;
    ota.resetDevTarget();
  }, [ota, state.allowDevMenu]);

  const tracks = allTracks ? allTracks.filter((track) => track.compatible) : null;

  return {
    enabled: state.allowDevMenu,
    state,
    tracks,
    allTracks,
    loading,
    busyKey,
    error,
    loadTargets,
    selectTarget,
    resetTarget,
  };
}
