import type { HanzioDevice, WindowMetrics } from './HanzioDevice.nitro';

export type { HanzioDevice, WindowMetrics };

export type AppState = 'active' | 'background';
export type HapticImpactStyle = 'light' | 'medium' | 'heavy';
export type HapticNotificationKind = 'success' | 'warning' | 'error';
export type PushPermissionStatus = 'granted' | 'denied' | 'undetermined';
export type StatusBarStyle = 'light' | 'dark' | 'auto';

export interface InAppBrowserOptions {
  barTintHex?: string;
  controlTintHex?: string;
}

export interface AlertOptions {
  title: string;
  message?: string;
  buttons?: string[];
  destructiveIndex?: number;
  cancelIndex?: number;
}

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel: string;
  cancelLabel: string;
  destructive?: boolean;
}

export interface DeviceAdapter {
  getSecureItem(key: string): string | undefined;
  setSecureItem(key: string, value: string): void;
  deleteSecureItem(key: string): void;
  impact(style?: HapticImpactStyle): void;
  selection(): void;
  notification(kind?: HapticNotificationKind): void;
  copyToClipboard(text: string): void;
  openExternalUrl(url: string): Promise<boolean>;
  openInAppBrowser(url: string, options?: InAppBrowserOptions): Promise<void>;
  showAlert(options: AlertOptions): Promise<number>;
  alert(title: string, message?: string, okLabel?: string): Promise<void>;
  confirm(options: ConfirmOptions): Promise<boolean>;
  shareTextFile(filename: string, content: string, mimeType: string): Promise<void>;
  requestAppReview(): Promise<void>;
  requestPushPermission(): Promise<PushPermissionStatus>;
  getPushPermissionStatus(): Promise<PushPermissionStatus>;
  getDevicePushToken(): Promise<string | undefined>;
  getPlatform(): 'ios' | 'android';
  getAppVersion(): string;
  getBuildNumber(): string;
  isPhysicalDevice(): boolean;
  getSystemLocale(): string;
  getWindowMetrics(): WindowMetrics;
  getMemoryUsageBytes(): number;
  getProcessUptimeMs(): number;
  getInitialUrl(): string | undefined;
  setStatusBarStyle(style: StatusBarStyle): void;
  setAppStateListener(callback?: (state: AppState) => void): void;
  setIncomingUrlListener(callback?: (url: string) => void): void;
}

/** True when running inside the Nitro native runtime (iOS/Android), false in Bun/Node tests. */
export function isNitroRuntimeAvailable(): boolean {
  return typeof globalThis !== 'undefined' && 'NitroModulesProxy' in globalThis;
}

function normalizePushStatus(value: string): PushPermissionStatus {
  if (value === 'granted' || value === 'denied') return value;
  return 'undetermined';
}

function createMemoryFallback(): DeviceAdapter {
  const secure = new Map<string, string>();
  const startedAt = Date.now();

  return {
    getSecureItem: (key) => secure.get(key),
    setSecureItem: (key, value) => {
      secure.set(key, value);
    },
    deleteSecureItem: (key) => {
      secure.delete(key);
    },
    impact: () => {},
    selection: () => {},
    notification: () => {},
    copyToClipboard: () => {},
    openExternalUrl: async () => true,
    openInAppBrowser: async () => {},
    showAlert: async () => 0,
    alert: async () => {},
    confirm: async () => true,
    shareTextFile: async () => {},
    requestAppReview: async () => {},
    requestPushPermission: async () => 'denied',
    getPushPermissionStatus: async () => 'undetermined',
    getDevicePushToken: async () => undefined,
    getPlatform: () => 'ios',
    getAppVersion: () => '0.0.0',
    getBuildNumber: () => '1',
    isPhysicalDevice: () => false,
    getSystemLocale: () => 'en-US',
    getWindowMetrics: () => ({ width: 390, height: 844, scale: 3 }),
    getMemoryUsageBytes: () => 0,
    getProcessUptimeMs: () => Math.max(0, Date.now() - startedAt),
    getInitialUrl: () => undefined,
    setStatusBarStyle: () => {},
    setAppStateListener: () => {},
    setIncomingUrlListener: () => {},
  };
}

function wrapNativeDevice(native: HanzioDevice): DeviceAdapter {
  return {
    getSecureItem: (key) => native.getSecureItem(key),
    setSecureItem: (key, value) => native.setSecureItem(key, value),
    deleteSecureItem: (key) => native.deleteSecureItem(key),
    impact: (style = 'medium') => native.impact(style),
    selection: () => native.selection(),
    notification: (kind = 'success') => native.notification(kind),
    copyToClipboard: (text) => native.copyToClipboard(text),
    openExternalUrl: (url) => native.openExternalUrl(url),
    openInAppBrowser: (url, options) =>
      native.openInAppBrowser(url, options?.barTintHex ?? '', options?.controlTintHex ?? ''),
    showAlert: (options) =>
      native.showAlert(
        options.title,
        options.message ?? '',
        options.buttons ?? ['OK'],
        options.destructiveIndex ?? -1,
        options.cancelIndex ?? -1,
      ),
    alert: async (title, message = '', okLabel = 'OK') => {
      await native.showAlert(title, message, [okLabel], -1, -1);
    },
    confirm: async (options) => {
      const idx = await native.showAlert(
        options.title,
        options.message ?? '',
        [options.cancelLabel, options.confirmLabel],
        options.destructive ? 1 : -1,
        0,
      );
      return idx === 1;
    },
    shareTextFile: (filename, content, mimeType) => native.shareTextFile(filename, content, mimeType),
    requestAppReview: () => native.requestAppReview(),
    requestPushPermission: async () => normalizePushStatus(await native.requestPushPermission()),
    getPushPermissionStatus: async () => normalizePushStatus(await native.getPushPermissionStatus()),
    getDevicePushToken: () => native.getDevicePushToken(),
    getPlatform: () => (native.getPlatform() === 'android' ? 'android' : 'ios'),
    getAppVersion: () => native.getAppVersion(),
    getBuildNumber: () => native.getBuildNumber(),
    isPhysicalDevice: () => native.isPhysicalDevice(),
    getSystemLocale: () => native.getSystemLocale(),
    getWindowMetrics: () => native.getWindowMetrics(),
    getMemoryUsageBytes: () => native.getMemoryUsageBytes(),
    getProcessUptimeMs: () => native.getProcessUptimeMs(),
    getInitialUrl: () => native.getInitialUrl(),
    setStatusBarStyle: (style) => native.setStatusBarStyle(style),
    setAppStateListener: (callback) =>
      native.setAppStateListener(
        callback
          ? (state) => {
              callback(state === 'background' ? 'background' : 'active');
            }
          : undefined,
      ),
    setIncomingUrlListener: (callback) => native.setIncomingUrlListener(callback),
  };
}

let adapterOverride: DeviceAdapter | null = null;
let cachedDefaultAdapter: DeviceAdapter | null = null;

function resolveDefaultAdapter(): DeviceAdapter {
  if (cachedDefaultAdapter) return cachedDefaultAdapter;
  if (isNitroRuntimeAvailable()) {
    try {
      const mod = require('#nitro/HanzioDevice') as { HanzioDevice: new () => HanzioDevice };
      cachedDefaultAdapter = wrapNativeDevice(new mod.HanzioDevice());
      return cachedDefaultAdapter;
    } catch {
      /* fall back to in-memory implementation when native module is unavailable */
    }
  }
  cachedDefaultAdapter = createMemoryFallback();
  return cachedDefaultAdapter;
}

export function getDevice(): DeviceAdapter {
  return adapterOverride ?? resolveDefaultAdapter();
}

/** Override the device adapter (primarily for unit tests). */
export function setDeviceAdapter(override: Partial<DeviceAdapter>): void {
  const base = createMemoryFallback();
  adapterOverride = { ...base, ...override };
}

/** Reset any test override and re-resolve the default adapter. */
export function resetDeviceAdapter(): void {
  adapterOverride = null;
  cachedDefaultAdapter = null;
}

const appStateListeners = new Set<(state: AppState) => void>();
const urlListeners = new Set<(url: string) => void>();

export function subscribeAppState(listener: (state: AppState) => void): () => void {
  const first = appStateListeners.size === 0;
  appStateListeners.add(listener);
  if (first) {
    getDevice().setAppStateListener((state) => {
      for (const fn of appStateListeners) fn(state);
    });
  }
  return () => {
    appStateListeners.delete(listener);
    if (appStateListeners.size === 0) {
      getDevice().setAppStateListener(undefined);
    }
  };
}

export function subscribeIncomingUrl(listener: (url: string) => void): () => void {
  const first = urlListeners.size === 0;
  urlListeners.add(listener);
  if (first) {
    getDevice().setIncomingUrlListener((url) => {
      for (const fn of urlListeners) fn(url);
    });
  }
  return () => {
    urlListeners.delete(listener);
    if (urlListeners.size === 0) {
      getDevice().setIncomingUrlListener(undefined);
    }
  };
}

/** Convenience facade delegating every call to the active device adapter. */
export const device: DeviceAdapter = {
  getSecureItem: (key) => getDevice().getSecureItem(key),
  setSecureItem: (key, value) => getDevice().setSecureItem(key, value),
  deleteSecureItem: (key) => getDevice().deleteSecureItem(key),
  impact: (style) => getDevice().impact(style),
  selection: () => getDevice().selection(),
  notification: (kind) => getDevice().notification(kind),
  copyToClipboard: (text) => getDevice().copyToClipboard(text),
  openExternalUrl: (url) => getDevice().openExternalUrl(url),
  openInAppBrowser: (url, options) => getDevice().openInAppBrowser(url, options),
  showAlert: (options) => getDevice().showAlert(options),
  alert: (title, message, okLabel) => getDevice().alert(title, message, okLabel),
  confirm: (options) => getDevice().confirm(options),
  shareTextFile: (filename, content, mimeType) => getDevice().shareTextFile(filename, content, mimeType),
  requestAppReview: () => getDevice().requestAppReview(),
  requestPushPermission: () => getDevice().requestPushPermission(),
  getPushPermissionStatus: () => getDevice().getPushPermissionStatus(),
  getDevicePushToken: () => getDevice().getDevicePushToken(),
  getPlatform: () => getDevice().getPlatform(),
  getAppVersion: () => getDevice().getAppVersion(),
  getBuildNumber: () => getDevice().getBuildNumber(),
  isPhysicalDevice: () => getDevice().isPhysicalDevice(),
  getSystemLocale: () => getDevice().getSystemLocale(),
  getWindowMetrics: () => getDevice().getWindowMetrics(),
  getMemoryUsageBytes: () => getDevice().getMemoryUsageBytes(),
  getProcessUptimeMs: () => getDevice().getProcessUptimeMs(),
  getInitialUrl: () => getDevice().getInitialUrl(),
  setStatusBarStyle: (style) => getDevice().setStatusBarStyle(style),
  setAppStateListener: (callback) => getDevice().setAppStateListener(callback),
  setIncomingUrlListener: (callback) => getDevice().setIncomingUrlListener(callback),
};
