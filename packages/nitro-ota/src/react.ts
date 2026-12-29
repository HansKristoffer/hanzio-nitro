import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createOtaUpdater,
  getOta,
  type OtaClient,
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
