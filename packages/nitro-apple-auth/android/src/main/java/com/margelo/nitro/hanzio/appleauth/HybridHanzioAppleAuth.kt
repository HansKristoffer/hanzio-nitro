package com.margelo.nitro.hanzio.appleauth

import com.margelo.nitro.core.Promise

class HybridHanzioAppleAuth : HybridHanzioAppleAuthSpec() {
  override fun isAvailable(): Boolean = false

  override fun signIn(nonce: String?): Promise<AppleSignInResult> = Promise.async {
    throw IllegalStateException("Sign in with Apple is only available on iOS")
  }

  companion object : HybridHanzioAppleAuthSpec.Companion {
    override fun constructor() = HybridHanzioAppleAuth()
  }
}
