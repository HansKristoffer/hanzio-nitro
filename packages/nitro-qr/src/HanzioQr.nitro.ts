import { Android, iOS, type HybridObject } from 'nitro-core';
import type { View } from 'nitro-ui-renderer/hybrids';

export * from '#nitro/HanzioQrScannerView';
export * from '#nitro/HanzioQrTools';

@iOS({ language: 'swift', implementation: { className: 'HybridHanzioQrScannerView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioQrScannerView' } })
export declare class HanzioQrScannerView extends View {
  public constructor();
  active: boolean;
  setOnScan(listener?: (data: string) => void): void;
}

@iOS({ language: 'swift', implementation: { className: 'HybridHanzioQrTools' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioQrTools' } })
export declare class HanzioQrTools extends HybridObject {
  public constructor();
  isAvailable(): boolean;
  /** `'granted'`, `'denied'`, or `'undetermined'`. */
  getCameraPermissionStatus(): string;
  requestCameraPermission(): Promise<boolean>;
}
