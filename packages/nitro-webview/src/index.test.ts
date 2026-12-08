import { describe, expect, test } from 'bun:test';
import { getWebViewHost, WebView } from './index';

describe('@hanskristoffer/nitro-webview', () => {
  test('returns null host outside native Nitro runtime without throwing', () => {
    expect(getWebViewHost()).toBeNull();
    expect(typeof WebView).toBe('function');
  });
});
