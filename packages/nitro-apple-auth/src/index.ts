import type { AppleSignInResult, HanzioAppleAuth } from './HanzioAppleAuth.nitro';

export type { AppleSignInResult, HanzioAppleAuth };

let cachedInstance: HanzioAppleAuth | null | undefined;

function getNativeAppleAuth(): HanzioAppleAuth | null {
  if (cachedInstance !== undefined) return cachedInstance;
  if (typeof globalThis === 'undefined' || !('NitroModulesProxy' in globalThis)) {
    cachedInstance = null;
    return null;
  }
  try {
    const mod = require('#nitro/HanzioAppleAuth') as {
      HanzioAppleAuth: new () => HanzioAppleAuth;
    };
    cachedInstance = new mod.HanzioAppleAuth();
    return cachedInstance;
  } catch {
    cachedInstance = null;
    return null;
  }
}

export function isAppleSignInAvailable(): boolean {
  return getNativeAppleAuth()?.isAvailable() ?? false;
}

export async function signInWithApple(): Promise<AppleSignInResult> {
  const native = getNativeAppleAuth();
  if (!native) {
    throw new Error('Sign in with Apple is unavailable outside the native iOS runtime');
  }
  return native.signIn();
}
