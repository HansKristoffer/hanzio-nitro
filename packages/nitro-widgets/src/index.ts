import type {
  HanzioWidgets,
  LiveActivityHandle,
  LiveActivityStateInput,
  StartLiveActivityInput,
} from './HanzioWidgets.nitro';

export type {
  HanzioWidgets,
  LiveActivityHandle,
  LiveActivityStateInput,
  StartLiveActivityInput,
};

export type DismissalPolicy = 'default' | 'immediate';

export interface StartLiveActivityOptions<TPayload = Record<string, unknown>> {
  kind: string;
  title: string;
  subtitle?: string;
  status?: string;
  startsAt?: Date | number;
  endsAt?: Date | number;
  /** Progress between 0 and 1. Omit for indeterminate. */
  progress?: number;
  /** Arbitrary JSON-serializable payload readable in SwiftUI via `state.decodePayload(...)`. */
  payload?: TPayload;
  /** Request an APNs push token so your backend can update the Live Activity remotely. */
  enablePushToken?: boolean;
}

/** A field you leave out keeps its current value. Pass `null` to clear it. */
export interface UpdateLiveActivityOptions<TPayload = Record<string, unknown>> {
  subtitle?: string | null;
  status?: string | null;
  startsAt?: Date | number | null;
  endsAt?: Date | number | null;
  progress?: number | null;
  payload?: TPayload | null;
  /** When iOS should mark the activity as outdated. Follows `endsAt` unless you set it. */
  staleAt?: Date | number | null;
}

export interface WidgetReloadOptions {
  /** Reload only this WidgetKit kind; omit to reload all timelines, or pass `false` to skip reload. */
  reloadKind?: string | false;
}

export interface WidgetsAdapter {
  setWidgetItem(suiteName: string, key: string, value: string): void;
  getWidgetItem(suiteName: string, key: string): string | undefined;
  removeWidgetItem(suiteName: string, key: string): void;
  reloadAllTimelines(): void;
  reloadTimelines(ofKind: string): void;
  publishWidgetSnapshot(suiteName: string, key: string, kind: string, json: string): void;
  hasInstalledWidget(kind: string): Promise<boolean>;
  isLiveActivitySupported(): boolean;
  startLiveActivity(input: StartLiveActivityInput): Promise<LiveActivityHandle>;
  updateLiveActivity(activityId: string, state: LiveActivityStateInput): Promise<boolean>;
  endLiveActivity(activityId: string, dismissalPolicy: DismissalPolicy): Promise<boolean>;
  endAllLiveActivities(): Promise<void>;
  dismissEndedLiveActivities(): void;
  listActiveLiveActivityIds(): string[];
  setPushTokenListener(callback?: (activityId: string, token: string) => void): void;
  setPushToStartTokenListener(callback?: (token: string) => void): void;
}

function isNitroRuntime(): boolean {
  return typeof globalThis !== 'undefined' && 'NitroModulesProxy' in globalThis;
}

function toEpochMs(value: Date | number | null | undefined): number {
  if (value === undefined || value === null) return 0;
  return value instanceof Date ? value.getTime() : value;
}

function createMemoryFallback(): WidgetsAdapter {
  const store = new Map<string, string>();
  const activeIds = new Set<string>();
  let seq = 0;

  return {
    setWidgetItem: (suite, key, value) => {
      store.set(`${suite}::${key}`, value);
    },
    getWidgetItem: (suite, key) => store.get(`${suite}::${key}`),
    removeWidgetItem: (suite, key) => {
      store.delete(`${suite}::${key}`);
    },
    reloadAllTimelines: () => {},
    reloadTimelines: () => {},
    publishWidgetSnapshot: (suite, key, _kind, json) => {
      store.set(`${suite}::${key}`, json);
    },
    hasInstalledWidget: async () => false,
    isLiveActivitySupported: () => false,
    startLiveActivity: async () => {
      const id = `mock-activity-${++seq}`;
      activeIds.add(id);
      return { id, pushToken: '' };
    },
    updateLiveActivity: async (id) => activeIds.has(id),
    endLiveActivity: async (id) => activeIds.delete(id),
    endAllLiveActivities: async () => {
      activeIds.clear();
    },
    dismissEndedLiveActivities: () => {},
    listActiveLiveActivityIds: () => Array.from(activeIds),
    setPushTokenListener: () => {},
    setPushToStartTokenListener: () => {},
  };
}

let adapterOverride: WidgetsAdapter | null = null;
let cachedDefaultAdapter: WidgetsAdapter | null = null;

function resolveDefaultAdapter(): WidgetsAdapter {
  if (cachedDefaultAdapter) return cachedDefaultAdapter;
  if (isNitroRuntime()) {
    try {
      const mod = require('#nitro/HanzioWidgets') as { HanzioWidgets: new () => HanzioWidgets };
      const native = new mod.HanzioWidgets();
      cachedDefaultAdapter = {
        setWidgetItem: (s, k, v) => native.setWidgetItem(s, k, v),
        getWidgetItem: (s, k) => native.getWidgetItem(s, k),
        removeWidgetItem: (s, k) => native.removeWidgetItem(s, k),
        reloadAllTimelines: () => native.reloadAllTimelines(),
        reloadTimelines: (kind) => native.reloadTimelines(kind),
        publishWidgetSnapshot: (s, k, kind, json) => native.publishWidgetSnapshot(s, k, kind, json),
        hasInstalledWidget: (kind) => native.hasInstalledWidget(kind),
        isLiveActivitySupported: () => native.isLiveActivitySupported(),
        startLiveActivity: (input) => native.startLiveActivity(input),
        updateLiveActivity: (id, state) => native.updateLiveActivity(id, state),
        endLiveActivity: (id, policy) => native.endLiveActivity(id, policy),
        endAllLiveActivities: () => native.endAllLiveActivities(),
        dismissEndedLiveActivities: () => native.dismissEndedLiveActivities(),
        listActiveLiveActivityIds: () => native.listActiveLiveActivityIds(),
        setPushTokenListener: (cb) => native.setPushTokenListener(cb),
        setPushToStartTokenListener: (cb) => native.setPushToStartTokenListener(cb),
      };
      return cachedDefaultAdapter;
    } catch {
      /* fall back to in-memory implementation outside native host */
    }
  }
  cachedDefaultAdapter = createMemoryFallback();
  return cachedDefaultAdapter;
}

export function getWidgetsAdapter(): WidgetsAdapter {
  return adapterOverride ?? resolveDefaultAdapter();
}

export function setWidgetsAdapter(override: Partial<WidgetsAdapter>): void {
  adapterOverride = { ...createMemoryFallback(), ...override };
}

export function resetWidgetsAdapter(): void {
  adapterOverride = null;
  cachedDefaultAdapter = null;
}

/**
 * Serializes `data` as JSON into the shared iOS App Group `UserDefaults` and
 * triggers a deduplicated, off-main-thread WidgetKit timeline reload.
 */
export function setWidgetData<T>(
  suiteName: string,
  key: string,
  data: T,
  options: WidgetReloadOptions = {},
): void {
  const adapter = getWidgetsAdapter();
  const json = JSON.stringify(data);
  if (options.reloadKind === false) {
    adapter.setWidgetItem(suiteName, key, json);
    return;
  }
  adapter.publishWidgetSnapshot(suiteName, key, options.reloadKind ?? '', json);
}

export function getWidgetData<T>(suiteName: string, key: string): T | undefined {
  const raw = getWidgetsAdapter().getWidgetItem(suiteName, key);
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

export function removeWidgetData(
  suiteName: string,
  key: string,
  options: WidgetReloadOptions = {},
): void {
  const adapter = getWidgetsAdapter();
  adapter.removeWidgetItem(suiteName, key);
  if (options.reloadKind === false) return;
  if (typeof options.reloadKind === 'string' && options.reloadKind.length > 0) {
    adapter.reloadTimelines(options.reloadKind);
  } else {
    adapter.reloadAllTimelines();
  }
}

export function reloadWidgets(kind?: string): void {
  const adapter = getWidgetsAdapter();
  if (kind) adapter.reloadTimelines(kind);
  else adapter.reloadAllTimelines();
}

export function hasInstalledWidget(kind: string): Promise<boolean> {
  return getWidgetsAdapter().hasInstalledWidget(kind);
}

export function isLiveActivitySupported(): boolean {
  return getWidgetsAdapter().isLiveActivitySupported();
}

export function startLiveActivity<TPayload = Record<string, unknown>>(
  options: StartLiveActivityOptions<TPayload>,
): Promise<LiveActivityHandle> {
  return getWidgetsAdapter().startLiveActivity({
    kind: options.kind,
    title: options.title,
    subtitle: options.subtitle ?? '',
    status: options.status ?? '',
    startsAtEpochMs: toEpochMs(options.startsAt),
    endsAtEpochMs: toEpochMs(options.endsAt),
    progress: options.progress ?? -1,
    payloadJson: options.payload !== undefined ? JSON.stringify(options.payload) : '{}',
    enablePushToken: options.enablePushToken ?? false,
  });
}

export function updateLiveActivity<TPayload = Record<string, unknown>>(
  activityId: string,
  options: UpdateLiveActivityOptions<TPayload>,
): Promise<boolean> {
  return getWidgetsAdapter().updateLiveActivity(activityId, {
    subtitle: options.subtitle === null ? '' : options.subtitle,
    status: options.status === null ? '' : options.status,
    startsAtEpochMs: options.startsAt === undefined ? undefined : toEpochMs(options.startsAt),
    endsAtEpochMs: options.endsAt === undefined ? undefined : toEpochMs(options.endsAt),
    progress: options.progress === null ? -1 : options.progress,
    payloadJson: options.payload === undefined ? undefined : JSON.stringify(options.payload ?? {}),
    staleAtEpochMs: options.staleAt === undefined ? undefined : toEpochMs(options.staleAt),
  });
}

export function endLiveActivity(
  activityId: string,
  dismissalPolicy: DismissalPolicy = 'default',
): Promise<boolean> {
  return getWidgetsAdapter().endLiveActivity(activityId, dismissalPolicy);
}

export function endAllLiveActivities(): Promise<void> {
  return getWidgetsAdapter().endAllLiveActivities();
}

export function dismissEndedLiveActivities(): void {
  getWidgetsAdapter().dismissEndedLiveActivities();
}

export function listActiveLiveActivityIds(): string[] {
  return getWidgetsAdapter().listActiveLiveActivityIds();
}

const pushTokenListeners = new Set<(activityId: string, token: string) => void>();
const pushToStartListeners = new Set<(token: string) => void>();

export function subscribeLiveActivityPushToken(
  listener: (activityId: string, token: string) => void,
): () => void {
  const first = pushTokenListeners.size === 0;
  pushTokenListeners.add(listener);
  if (first) {
    getWidgetsAdapter().setPushTokenListener((activityId, token) => {
      for (const fn of pushTokenListeners) fn(activityId, token);
    });
  }
  return () => {
    pushTokenListeners.delete(listener);
    if (pushTokenListeners.size === 0) {
      getWidgetsAdapter().setPushTokenListener(undefined);
    }
  };
}

export function subscribePushToStartToken(listener: (token: string) => void): () => void {
  const first = pushToStartListeners.size === 0;
  pushToStartListeners.add(listener);
  if (first) {
    getWidgetsAdapter().setPushToStartTokenListener((token) => {
      for (const fn of pushToStartListeners) fn(token);
    });
  }
  return () => {
    pushToStartListeners.delete(listener);
    if (pushToStartListeners.size === 0) {
      getWidgetsAdapter().setPushToStartTokenListener(undefined);
    }
  };
}
