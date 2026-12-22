import type { AppleSignInResult, HanzioAppleAuth } from './HanzioAppleAuth.nitro';

export type { AppleSignInResult, HanzioAppleAuth };

export interface AppleSignInOptions {
  /**
   * A random value your backend also receives. Apple signs it into the identity
   * token exactly as given, so a stolen token can't be used for another sign-in.
   */
  nonce?: string;
}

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

/** Rejects when the user cancels, or when another sign-in is still open. */
export async function signInWithApple(options: AppleSignInOptions = {}): Promise<AppleSignInResult> {
  const native = getNativeAppleAuth();
  if (!native) {
    throw new Error('Sign in with Apple is unavailable outside the native iOS runtime');
  }
  return native.signIn(options.nonce);
}
