package com.margelo.nitro.hanzio.photos

import com.margelo.nitro.core.Promise

class HybridHanzioPhotos : HybridHanzioPhotosSpec() {
  override fun isAvailable(): Boolean = false

  /** Resolving with `null` would look as if the user had cancelled. */
  override fun pickPhoto(
    quality: Double,
    maxDimension: Double,
    includeBase64: Boolean,
  ): Promise<PickedPhoto?> = Promise.async {
    throw UnsupportedOperationException("Picking a photo is not supported on Android yet")
  }

  companion object : HybridHanzioPhotosSpec.Companion {
    override fun constructor() = HybridHanzioPhotos()
  }
}
