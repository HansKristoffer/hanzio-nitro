package com.margelo.nitro.hanzio.ui

import android.graphics.Color
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callOnUI
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.HybridViewController
import com.margelo.nitro.renderer.HybridViewSpec
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState

/**
 * A full-screen presentation has its own controller, above the native toolbar.
 * Keep the placeholder in the source tree so its lifetime matches its screen.
 */
class HybridHanzioModalScreen private constructor(
  private val anchor: FrameLayout,
  override val nativeState: ViewState,
) : HybridHanzioModalScreenSpec(), NativeView, ViewOperations by nativeState {
  override val viewController = HybridViewController.constructor()
  private val content get() = viewController.rootState.view
  private val childHost get() = if (presentation == "fullScreenModal") viewController.rootState else nativeState
  private val hidden = mutableListOf<View>()
  private var onDismiss: Callback<() -> Unit>? = null

  override var presentation: String = "formSheet"
    set(value) {
      if (value != "fullScreenModal") {
        warnUnsupported("ModalScreen.$value", "renders its children inline. Use fullScreenModal with Sheet for a bottom sheet")
      }
      field = value
    }
  override var detents: DoubleArray = DoubleArray(0)
  override var showGrabber: Boolean = true
  override var sheetBackgroundColor: String = ""
    set(value) {
      field = value
      content.setBackgroundColor(parseColorOrNull(value) ?: Color.TRANSPARENT)
    }

  init {
    nativeState.bind(this)
    anchor.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
      override fun onViewAttachedToWindow(v: View) {
        if (presentation == "fullScreenModal") anchor.post { present() }
      }

      override fun onViewDetachedFromWindow(v: View) {
        // Dismissing from a tap can unmount the anchor inside TouchArbiter.deliver.
        // Detaching its root there would dispatch a nested ACTION_CANCEL.
        val host = content.parent as? ViewGroup ?: return
        host.post { if (!anchor.isAttachedToWindow) removeOverlay() }
      }
    })
  }

  private fun present() {
    if (!anchor.isAttachedToWindow || content.parent != null) return
    val host = AndroidHost.activity.findViewById<ViewGroup>(android.R.id.content)
    for (i in 0 until host.childCount) {
      val child = host.getChildAt(i)
      hidden.add(child)
      val state = accessibility.getOrPut(child) { HiddenView(child.importantForAccessibility) }
      state.overlays++
      child.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    }
    content.isClickable = true
    host.addView(content, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    content.requestApplyInsets()
  }

  private fun removeOverlay() {
    (content.parent as? ViewGroup)?.removeView(content)
    for (child in hidden) {
      val state = accessibility[child] ?: continue
      if (--state.overlays == 0) {
        child.importantForAccessibility = state.original
        accessibility.remove(child)
      }
    }
    hidden.clear()
  }

  override fun appendChild(child: HybridViewSpec) = childHost.appendChild(child)

  override fun insertBefore(child: HybridViewSpec, beforeChild: HybridViewSpec) =
    childHost.insertBefore(child, beforeChild)

  override fun removeChild(child: HybridViewSpec) = childHost.removeChild(child)

  override fun setOnDismiss(listener: Callback<() -> Unit>?) {
    onDismiss = listener
  }

  override fun dismiss() {
    (content.parent as? ViewGroup)?.post { removeOverlay() }
    onDismiss?.callOnUI()
  }

  companion object : HybridHanzioModalScreenSpec.Companion {
    // Restore the original value even when stacked modals close out of order.
    private class HiddenView(val original: Int, var overlays: Int = 0)
    private val accessibility = java.util.WeakHashMap<View, HiddenView>()

    override fun constructor(): HybridHanzioModalScreen {
      val anchor = FrameLayout(AndroidHost.context)
      return HybridHanzioModalScreen(anchor, ViewState(anchor))
    }
  }
}
