import { describe, expect, test } from 'bun:test';
import { isAppleSignInAvailable, signInWithApple } from './index';

describe('@hanskristoffer/nitro-apple-auth', () => {
  test('reports unavailable outside native iOS runtime', async () => {
    expect(isAppleSignInAvailable()).toBe(false);
    await expect(signInWithApple()).rejects.toThrow(/unavailable/i);
  });
});
