package com.margelo.nitro.hanzio.photos

import com.margelo.nitro.core.Promise

class HybridHanzioPhotos : HybridHanzioPhotosSpec() {
  override fun pickPhoto(quality: Double): Promise<PickedPhoto?> = Promise.async { null }

  companion object : HybridHanzioPhotosSpec.Companion {
    override fun constructor() = HybridHanzioPhotos()
  }
}
