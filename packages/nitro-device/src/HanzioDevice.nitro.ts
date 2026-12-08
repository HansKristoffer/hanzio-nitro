import { Android, iOS, type HybridObject } from 'nitro-core';

export * from '#nitro/HanzioDevice';

export interface WindowMetrics {
  width: number;
  height: number;
  scale: number;
}

export interface NetworkPath {
  /** `'online'`, `'offline'`, or `'unknown'`. */
  status: string;
  /** `'wifi'`, `'cellular'`, `'wired'`, `'other'`, or `'none'`. */
  kind: string;
}

export interface AppShortcutItem {
  id: string;
  title: string;
  subtitle: string;
  href: string;
  /** SF Symbol name on iOS, drawable resource name on Android, or empty string for default. */
  icon: string;
}

@iOS({ language: 'swift', implementation: { className: 'HybridHanzioDevice' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioDevice' } })
export declare class HanzioDevice extends HybridObject {
  public constructor();

  // Secure storage (iOS Keychain / Android private SharedPreferences)
  getSecureItem(key: string): string | undefined;
  setSecureItem(key: string, value: string): void;
  deleteSecureItem(key: string): void;

  // Crypto primitives Hermes lacks
  randomBytes(length: number): ArrayBuffer;
  /** `'SHA-256'`, `'SHA-384'`, or `'SHA-512'`. */
  digest(algorithm: string, data: ArrayBuffer): ArrayBuffer;

  // Haptics
  impact(style: string): void;
  selection(): void;
  notification(kind: string): void;

  // Clipboard & URLs
  copyToClipboard(text: string): void;
  openExternalUrl(url: string): Promise<boolean>;
  openInAppBrowser(url: string, barTintHex: string, controlTintHex: string): Promise<void>;

  // Native dialogs, sharing & store review
  showAlert(
    title: string,
    message: string,
    buttons: string[],
    destructiveIndex: number,
    cancelIndex: number,
  ): Promise<number>;
  shareTextFile(filename: string, content: string, mimeType: string): Promise<void>;
  requestAppReview(): Promise<void>;

  // Push notifications & Quick Actions
  requestPushPermission(): Promise<string>;
  getPushPermissionStatus(): Promise<string>;
  getDevicePushToken(): Promise<string | undefined>;
  getApsEnvironment(): string;
  setNotificationResponseListener(callback?: (bodyJson: string) => void): void;
  setAppShortcuts(items: AppShortcutItem[]): void;
  setAppShortcutListener(callback?: (href: string) => void): void;

  // Network reachability
  getNetworkPath(): NetworkPath;
  setNetworkPathListener(callback?: (path: NetworkPath) => void): void;

  // App, device & runtime diagnostics
  getPlatform(): string;
  getAppVersion(): string;
  getBuildNumber(): string;
  isPhysicalDevice(): boolean;
  getSystemLocale(): string;
  getWindowMetrics(): WindowMetrics;
  getMemoryUsageBytes(): number;
  getProcessUptimeMs(): number;
  getInitialUrl(): string | undefined;
  setStatusBarStyle(style: string): void;

  // Lifecycle & deep-link subscriptions
  setAppStateListener(callback?: (state: string) => void): void;
  setIncomingUrlListener(callback?: (url: string) => void): void;
}
