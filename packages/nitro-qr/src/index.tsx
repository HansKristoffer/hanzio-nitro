import type { SharedViewProps } from 'nitro-ui-renderer';
import type { ComponentType } from 'react';
import type { HanzioQrScannerView, HanzioQrTools } from './HanzioQr.nitro';

export type { HanzioQrScannerView, HanzioQrTools };

export type CameraPermissionStatus = 'granted' | 'denied' | 'undetermined';

export interface QrScannerViewProps extends SharedViewProps {
  active?: boolean;
  onScan?: (data: string) => void;
}

declare module 'nitro-ui-renderer' {
  interface ViewDefinitionMap {
    HanzioQrScannerView: { view: HanzioQrScannerView; props: QrScannerViewProps };
  }
}

let cachedHost: ComponentType<QrScannerViewProps> | null | undefined;
let cachedTools: HanzioQrTools | null | undefined;

function isNitroRuntime(): boolean {
  return typeof globalThis !== 'undefined' && 'NitroModulesProxy' in globalThis;
}

export function getQrScannerHost(): ComponentType<QrScannerViewProps> | null {
  if (cachedHost !== undefined) return cachedHost;
  if (!isNitroRuntime()) {
    cachedHost = null;
    return null;
  }
  const { registerView, viewPropsSetters } =
    require('nitro-ui-renderer') as typeof import('nitro-ui-renderer');
  const { HanzioQrScannerView: NativeScanner } = require('#nitro/HanzioQrScannerView') as {
    HanzioQrScannerView: new () => HanzioQrScannerView;
  };
  cachedHost = registerView('HanzioQrScannerView', () => new NativeScanner(), {
    ...viewPropsSetters,
    active: (view, active) => {
      view.active = Boolean(active);
    },
    onScan: (view, cb) => {
      view.setOnScan(cb);
    },
  }) as unknown as ComponentType<QrScannerViewProps>;
  return cachedHost;
}

function getQrTools(): HanzioQrTools | null {
  if (cachedTools !== undefined) return cachedTools;
  if (!isNitroRuntime()) {
    cachedTools = null;
    return null;
  }
  try {
    const mod = require('#nitro/HanzioQrTools') as { HanzioQrTools: new () => HanzioQrTools };
    cachedTools = new mod.HanzioQrTools();
    return cachedTools;
  } catch {
    cachedTools = null;
    return null;
  }
}

/** False without a camera, and on Android, which has no scanner here yet. */
export function isQrScannerAvailable(): boolean {
  return getQrTools()?.isAvailable() ?? false;
}

export function getCameraPermissionStatus(): CameraPermissionStatus {
  const status = getQrTools()?.getCameraPermissionStatus();
  if (status === 'granted' || status === 'denied') return status;
  return 'undetermined';
}

/** Always rejects on Android, so a missing scanner isn't taken for a denied permission. */
export async function requestCameraPermission(): Promise<boolean> {
  const tools = getQrTools();
  if (!tools) return false;
  return tools.requestCameraPermission();
}

export function QrScannerView({ active = true, onScan, ...rest }: QrScannerViewProps) {
  const Host = getQrScannerHost();
  if (!Host) return null;
  return <Host active={active} onScan={onScan} {...rest} />;
}
