package com.margelo.nitro.hanzio.qr

import android.Manifest
import android.content.pm.PackageManager
import android.util.Log
import android.widget.FrameLayout
import androidx.core.content.ContextCompat
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.Promise
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState

class HybridHanzioQrScannerView private constructor(
  view: FrameLayout,
  override val nativeState: ViewState,
) : HybridHanzioQrScannerViewSpec(), NativeView, ViewOperations by nativeState {
  override var active: Boolean = false
  private var onScan: Callback<(data: String) -> Unit>? = null

  init {
    nativeState.bind(this)
    Log.w("HanzioQr", "QrScannerView is not supported on Android yet and stays empty")
  }

  override fun setOnScan(listener: Callback<(data: String) -> Unit>?) {
    onScan = listener
  }

  companion object : HybridHanzioQrScannerViewSpec.Companion {
    override fun constructor(): HybridHanzioQrScannerView {
      val view = FrameLayout(AndroidHost.context)
      return HybridHanzioQrScannerView(view, ViewState(view))
    }
  }
}

class HybridHanzioQrTools : HybridHanzioQrToolsSpec() {
  override fun isAvailable(): Boolean = false

  override fun getCameraPermissionStatus(): String {
    val granted = ContextCompat.checkSelfPermission(
      AndroidHost.context,
      Manifest.permission.CAMERA,
    ) == PackageManager.PERMISSION_GRANTED
    return if (granted) "granted" else "undetermined"
  }

  /** Resolving with `false` would look as if the user had refused the camera. */
  override fun requestCameraPermission(): Promise<Boolean> = Promise.async {
    throw UnsupportedOperationException("Scanning codes is not supported on Android yet")
  }

  companion object : HybridHanzioQrToolsSpec.Companion {
    override fun constructor() = HybridHanzioQrTools()
  }
}
