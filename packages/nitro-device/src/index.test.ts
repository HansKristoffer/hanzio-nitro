import { afterEach, describe, expect, test } from 'bun:test';
import {
  device,
  isNitroRuntimeAvailable,
  resetDeviceAdapter,
  setDeviceAdapter,
  subscribeAppState,
  subscribeIncomingUrl,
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

  test('fan-outs app state and incoming URL subscriptions and cleans up', () => {
    let activeAppStateCb: ((state: 'active' | 'background') => void) | undefined;
    let activeUrlCb: ((url: string) => void) | undefined;

    setDeviceAdapter({
      setAppStateListener: (cb) => {
        activeAppStateCb = cb;
      },
      setIncomingUrlListener: (cb) => {
        activeUrlCb = cb;
      },
    });

    const states: string[] = [];
    const urls: string[] = [];

    const unsubStateA = subscribeAppState((s) => states.push(`a:${s}`));
    const unsubStateB = subscribeAppState((s) => states.push(`b:${s}`));
    const unsubUrl = subscribeIncomingUrl((u) => urls.push(u));

    activeAppStateCb?.('background');
    activeUrlCb?.('myapp://callback?ok=1');

    expect(states).toEqual(['a:background', 'b:background']);
    expect(urls).toEqual(['myapp://callback?ok=1']);

    unsubStateA();
    expect(activeAppStateCb).toBeDefined();
    unsubStateB();
    expect(activeAppStateCb).toBeUndefined();

    unsubUrl();
    expect(activeUrlCb).toBeUndefined();
  });
});
