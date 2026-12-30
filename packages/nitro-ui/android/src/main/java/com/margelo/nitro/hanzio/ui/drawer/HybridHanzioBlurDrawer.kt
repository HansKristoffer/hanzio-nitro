package com.margelo.nitro.hanzio.ui

import android.view.View
import android.view.ViewGroup
import com.margelo.nitro.core.Callback
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.HybridViewSpec
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState

class HybridHanzioBlurDrawer private constructor(
  private val drawer: BlurDrawerView,
  override val nativeState: ViewState,
) : HybridHanzioBlurDrawerSpec(), NativeView, ViewOperations by nativeState {
  init {
    nativeState.bind(this)
  }

  override fun configure(options: BlurDrawerOptions) = drawer.configure(options)

  override fun setOnStateChange(listener: Callback<(Boolean, Double) -> Unit>?) {
    drawer.onStateChange = listener
  }

  override fun setOnTransitionEnd(listener: Callback<(Boolean) -> Unit>?) {
    drawer.onTransitionEnd = listener
  }

  override fun setOnProgress(listener: Callback<(Double) -> Unit>?) {
    drawer.onProgress = listener
  }

  // The React wrapper always mounts three views, in content, panel, footer order.
  private val children = mutableListOf<View>()

  override fun appendChild(child: HybridViewSpec) = mount(child, null)

  override fun insertBefore(child: HybridViewSpec, beforeChild: HybridViewSpec) {
    if (child !== beforeChild) mount(child, ViewState.of(beforeChild).view)
  }

  private fun mount(child: HybridViewSpec, before: View?) {
    val state = ViewState.of(child)
    children.remove(state.view)
    val index = if (before == null) children.size else children.indexOf(before)
    require(index >= 0) { "Drawer sibling is missing." }
    children.add(index, state.view)
    state.parentReference = this
    syncSlots()
  }

  override fun removeChild(child: HybridViewSpec) {
    val state = ViewState.of(child)
    children.remove(state.view)
    (state.view.parent as? ViewGroup)?.removeView(state.view)
    state.parentReference = null
    syncSlots()
  }

  private fun syncSlots() {
    children.forEachIndexed { index, view ->
      val host = drawer.slots.getOrNull(index)
      if (view.parent !== host) {
        (view.parent as? ViewGroup)?.removeView(view)
        host?.addView(view)
      }
    }
  }

  companion object : HybridHanzioBlurDrawerSpec.Companion {
    override fun constructor(): HybridHanzioBlurDrawer {
      val drawer = BlurDrawerView(AndroidHost.context)
      return HybridHanzioBlurDrawer(drawer, ViewState(drawer))
    }
  }
}
