import { describe, expect, test } from 'bun:test';
import {
  getCameraPermissionStatus,
  getQrScannerHost,
  isQrScannerAvailable,
  QrScannerView,
  requestCameraPermission,
} from './index';

describe('@hanskristoffer/nitro-qr', () => {
  test('returns safe fallbacks outside native Nitro runtime', async () => {
    expect(getQrScannerHost()).toBeNull();
    expect(typeof QrScannerView).toBe('function');
    expect(getCameraPermissionStatus()).toBe('undetermined');
    expect(await requestCameraPermission()).toBe(false);
    expect(isQrScannerAvailable()).toBe(false);
  });
});
