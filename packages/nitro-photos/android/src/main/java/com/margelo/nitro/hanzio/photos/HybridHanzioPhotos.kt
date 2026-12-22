package com.margelo.nitro.hanzio.photos

import com.margelo.nitro.core.Promise

class HybridHanzioPhotos : HybridHanzioPhotosSpec() {
  override fun pickPhoto(
    quality: Double,
    maxDimension: Double,
    includeBase64: Boolean,
  ): Promise<PickedPhoto?> = Promise.async { null }

  companion object : HybridHanzioPhotosSpec.Companion {
    override fun constructor() = HybridHanzioPhotos()
  }
}
