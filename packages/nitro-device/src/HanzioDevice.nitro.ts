import { Android, iOS, type HybridObject } from 'nitro-core';

export * from '#nitro/HanzioDevice';

export interface WindowMetrics {
  width: number;
  height: number;
  scale: number;
}

@iOS({ language: 'swift', implementation: { className: 'HybridHanzioDevice' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioDevice' } })
export declare class HanzioDevice extends HybridObject {
  public constructor();

  // Secure storage (iOS Keychain / Android private SharedPreferences)
  getSecureItem(key: string): string | undefined;
  setSecureItem(key: string, value: string): void;
  deleteSecureItem(key: string): void;

  // Haptics
  impact(style: string): void;
  selection(): void;
  notification(kind: string): void;

  // Clipboard & URLs
  copyToClipboard(text: string): void;
  openExternalUrl(url: string): Promise<boolean>;
  openInAppBrowser(url: string, barTintHex: string, controlTintHex: string): Promise<void>;

  // Native dialogs & share sheet
  showAlert(
    title: string,
    message: string,
    buttons: string[],
    destructiveIndex: number,
    cancelIndex: number,
  ): Promise<number>;
  shareTextFile(filename: string, content: string, mimeType: string): Promise<void>;
  requestAppReview(): Promise<void>;

  // Push notifications
  requestPushPermission(): Promise<string>;
  getPushPermissionStatus(): Promise<string>;
  getDevicePushToken(): Promise<string | undefined>;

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
