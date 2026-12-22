import { afterEach, describe, expect, test } from 'bun:test';
import {
  device,
  isNitroRuntimeAvailable,
  resetDeviceAdapter,
  setDeviceAdapter,
  subscribeAppShortcut,
  subscribeAppState,
  subscribeIncomingUrl,
  subscribeNetworkPath,
  subscribeNotificationResponse,
} from './index';

afterEach(() => {
  resetDeviceAdapter();
});

describe('@hanskristoffer/nitro-device', () => {
  test('detects non-Nitro test environment safely', () => {
    expect(isNitroRuntimeAvailable()).toBe(false);
  });

  test('in-memory fallback persists and deletes secure items', () => {
    expect(device.getSecureItem('token')).toBeUndefined();
    device.setSecureItem('token', 'abc123');
    expect(device.getSecureItem('token')).toBe('abc123');
    device.deleteSecureItem('token');
    expect(device.getSecureItem('token')).toBeUndefined();
  });

  test('provides randomBytes and SHA-256 digest in Bun fallback', () => {
    const rnd = device.randomBytes(32);
    expect(rnd.byteLength).toBe(32);

    const input = new TextEncoder().encode('hello');
    const hash = new Uint8Array(device.digest('SHA-256', input.buffer as ArrayBuffer));
    const hex = Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('');
    expect(hex).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
  });

  test('refuses to run on the test fallback inside an app that misses the native module', () => {
    const runtime = globalThis as { NitroModulesProxy?: unknown };
    runtime.NitroModulesProxy = {};
    try {
      expect(() => device.setSecureItem('token', 'abc123')).toThrow(/native module is missing/);
      expect(() => device.randomBytes(32)).toThrow(/native module is missing/);
    } finally {
      delete runtime.NitroModulesProxy;
    }
  });

  test('fan-outs app state, URL, network path, notification, and shortcut subscriptions', () => {
    let activeAppStateCb: ((state: 'active' | 'background') => void) | undefined;
    let activeUrlCb: ((url: string) => void) | undefined;
    let activeNetCb: ((p: { status: string; kind: string }) => void) | undefined;
    let activeNotifCb: ((b: string) => void) | undefined;
    let activeShortcutCb: ((h: string) => void) | undefined;

    setDeviceAdapter({
      setAppStateListener: (cb) => {
        activeAppStateCb = cb;
      },
      setIncomingUrlListener: (cb) => {
        activeUrlCb = cb;
      },
      setNetworkPathListener: (cb) => {
        activeNetCb = cb;
      },
      setNotificationResponseListener: (cb) => {
        activeNotifCb = cb;
      },
      setAppShortcutListener: (cb) => {
        activeShortcutCb = cb;
      },
    });

    const events: string[] = [];
    const u1 = subscribeAppState((s) => events.push(`state:${s}`));
    const u2 = subscribeIncomingUrl((u) => events.push(`url:${u}`));
    const u3 = subscribeNetworkPath((p) => events.push(`net:${p.status}:${p.kind}`));
    const u4 = subscribeNotificationResponse((b) => events.push(`notif:${b}`));
    const u5 = subscribeAppShortcut((h) => events.push(`shortcut:${h}`));

    activeAppStateCb?.('background');
    activeUrlCb?.('myapp://callback?ok=1');
    activeNetCb?.({ status: 'online', kind: 'cellular' });
    activeNotifCb?.('{"id":"1"}');
    activeShortcutCb?.('/book');

    expect(events).toEqual([
      'state:background',
      'url:myapp://callback?ok=1',
      'net:online:cellular',
      'notif:{"id":"1"}',
      'shortcut:/book',
    ]);

    u1();
    u2();
    u3();
    u4();
    u5();
    expect(activeAppStateCb).toBeUndefined();
    expect(activeUrlCb).toBeUndefined();
    expect(activeNetCb).toBeUndefined();
    expect(activeNotifCb).toBeUndefined();
    expect(activeShortcutCb).toBeUndefined();
  });
});
