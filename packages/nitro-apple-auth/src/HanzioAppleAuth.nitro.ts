import { Android, iOS, type HybridObject } from 'nitro-core';

export * from '#nitro/HanzioAppleAuth';

export interface AppleSignInResult {
  identityToken: string;
  email: string;
  givenName: string;
  familyName: string;
}

@iOS({ language: 'swift', implementation: { className: 'HybridHanzioAppleAuth' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioAppleAuth' } })
export declare class HanzioAppleAuth extends HybridObject {
  public constructor();
  isAvailable(): boolean;
  signIn(nonce?: string): Promise<AppleSignInResult>;
}
