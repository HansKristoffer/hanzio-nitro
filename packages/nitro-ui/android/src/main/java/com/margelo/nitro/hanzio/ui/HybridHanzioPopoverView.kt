package com.margelo.nitro.hanzio.ui

import android.graphics.Color
import android.graphics.Rect
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.PopupWindow
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callOnUI
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.HybridViewController
import com.margelo.nitro.renderer.HybridViewControllerSpec
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState
import kotlin.math.roundToInt

/**
 * Anchored native Android `PopupWindow` popover.
 * Its own view acts as the anchor; children are hosted inside the popup container.
 */
class HybridHanzioPopoverView private constructor(
  private val anchor: FrameLayout,
  private val contentHost: FrameLayout,
  override val nativeState: ViewState,
  override val viewController: HybridViewControllerSpec,
) : HybridHanzioPopoverViewSpec(), NativeView, ViewOperations by nativeState {
  private var popup: PopupWindow? = null
  private var onDismiss: Callback<() -> Unit>? = null
  private var dismissingProgrammatically = false

  override var open: Boolean = false
    set(value) {
      if (field == value) return
      field = value
      if (value) anchor.post { showPopup() } else dismissPopup(notify = false)
    }

  override var preferredEdge: String = "any"
  override var popoverBackgroundColor: String = ""
    set(value) {
      field = value
      applySurface()
    }
  override var contentWidth: Double = 260.0
  override var contentHeight: Double = 0.0

  init {
    nativeState.bind(this)
    applySurface()
    anchor.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
      override fun onViewAttachedToWindow(v: View) {
        if (open) anchor.post { showPopup() }
      }

      override fun onViewDetachedFromWindow(v: View) {
        dismissPopup(notify = false)
      }
    })
  }

  private fun applySurface() {
    val density = anchor.resources.displayMetrics.density
    val isDark = (anchor.resources.configuration.uiMode and
      android.content.res.Configuration.UI_MODE_NIGHT_MASK) ==
      android.content.res.Configuration.UI_MODE_NIGHT_YES
    val bg = parseColorOrNull(popoverBackgroundColor)
      ?: if (isDark) 0xFF232629.toInt() else Color.WHITE
    contentHost.background = GradientDrawable().apply {
      setColor(bg)
      cornerRadius = 16f * density
    }
    contentHost.clipToOutline = true
  }

  private fun showPopup() {
    if (!open || !anchor.isAttachedToWindow) return
    if (popup?.isShowing == true) return
    val density = anchor.resources.displayMetrics.density
    val wPx = if (contentWidth > 0) (contentWidth * density).roundToInt() else ViewGroup.LayoutParams.WRAP_CONTENT
    val hPx = if (contentHeight > 0) (contentHeight * density).roundToInt() else ViewGroup.LayoutParams.WRAP_CONTENT

    (contentHost.parent as? ViewGroup)?.removeView(contentHost)
    val win = PopupWindow(contentHost, wPx, hPx, true).apply {
      isOutsideTouchable = true
      elevation = 10f * density
      // PopupWindow casts the shadow from its own drawable's outline.
      setBackgroundDrawable(contentHost.background.constantState?.newDrawable())
      setOnDismissListener {
        popup = null
        val wasProgrammatic = dismissingProgrammatically
        dismissingProgrammatically = false
        if (open) {
          open = false
          if (!wasProgrammatic) onDismiss?.callOnUI()
        }
      }
    }
    popup = win
    val gap = (6f * density).roundToInt()
    val bounds = Rect()
    anchor.getWindowVisibleDisplayFrame(bounds)
    val location = IntArray(2)
    anchor.getLocationOnScreen(location)
    // Align the outer edges so a trailing toolbar button keeps its screen margin.
    val alignment = if (location[0] + anchor.width / 2 > bounds.centerX()) Gravity.RIGHT else Gravity.LEFT
    val offset = if (preferredEdge == "top" && hPx > 0) -(anchor.height + hPx + gap) else gap
    win.showAsDropDown(anchor, 0, offset, alignment)
  }

  private fun dismissPopup(notify: Boolean) {
    val win = popup ?: return
    dismissingProgrammatically = !notify
    win.dismiss()
  }

  override fun setOnDismiss(listener: Callback<() -> Unit>?) {
    onDismiss = listener
  }

  override fun dismiss() {
    open = false
    dismissPopup(notify = false)
  }

  override fun appendChild(child: com.margelo.nitro.renderer.HybridViewSpec) {
    val childView = (child as? NativeView)?.nativeState?.view ?: return
    (childView.parent as? ViewGroup)?.removeView(childView)
    contentHost.addView(childView)
  }

  override fun insertBefore(
    child: com.margelo.nitro.renderer.HybridViewSpec,
    beforeChild: com.margelo.nitro.renderer.HybridViewSpec,
  ) {
    val childView = (child as? NativeView)?.nativeState?.view ?: return
    val beforeView = (beforeChild as? NativeView)?.nativeState?.view
    (childView.parent as? ViewGroup)?.removeView(childView)
    val index = if (beforeView != null) contentHost.indexOfChild(beforeView) else -1
    if (index >= 0) contentHost.addView(childView, index) else contentHost.addView(childView)
  }

  override fun removeChild(child: com.margelo.nitro.renderer.HybridViewSpec) {
    val childView = (child as? NativeView)?.nativeState?.view ?: return
    contentHost.removeView(childView)
  }

  companion object : HybridHanzioPopoverViewSpec.Companion {
    override fun constructor(): HybridHanzioPopoverView {
      val ctx = AndroidHost.context
      val anchor = FrameLayout(ctx)
      val contentHost = FrameLayout(ctx)
      val vc = HybridViewController.constructor()
      return HybridHanzioPopoverView(anchor, contentHost, ViewState(anchor), vc)
    }
  }
}
