package com.margelo.nitro.hanzio.ui

import android.animation.ValueAnimator
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.text.TextUtils
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.ViewConfiguration
import android.view.animation.DecelerateInterpolator
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import androidx.core.view.ViewCompat
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callOnUI
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState
import java.lang.ref.WeakReference
import kotlin.math.abs
import kotlin.math.roundToInt

class HybridHanzioSwipeActionsView private constructor(
  private val row: SwipeRow,
  override val nativeState: ViewState,
) : HybridHanzioSwipeActionsViewSpec(), NativeView, ViewOperations by nativeState {
  override var actions: Array<SwipeAction> = emptyArray()
  override var actionsBackground: String = ""
  override var labelColor: String = ""
  override var resetKey: String = ""
    set(value) {
      if (field != value) row.close(animated = false)
      field = value
    }

  init {
    nativeState.bind(this)
  }

  override fun afterUpdate() {
    nativeState.afterUpdate()
    row.update(actions, actionsBackground, labelColor)
  }

  override fun close() = row.close()

  override fun setOnAction(listener: Callback<(id: String) -> Unit>?) {
    row.onAction = listener
  }

  companion object : HybridHanzioSwipeActionsViewSpec.Companion {
    override fun constructor(): HybridHanzioSwipeActionsView {
      val row = SwipeRow(AndroidHost.context)
      return HybridHanzioSwipeActionsView(row, ViewState(row))
    }
  }
}

private class SwipeRow(context: Context) : FrameLayout(context) {
  companion object {
    private var openRow: WeakReference<SwipeRow>? = null
  }

  var onAction: Callback<(String) -> Unit>? = null
  private var actions: Array<SwipeAction> = emptyArray()
  private val accessibilityActions = mutableListOf<Int>()
  private var textColor = Color.WHITE
  private val tray = LinearLayout(context)
  private val direction get() = if (layoutDirection == LAYOUT_DIRECTION_RTL) -1 else 1
  private val isOpen get() = openRow?.get() === this
  private val slop = ViewConfiguration.get(context).scaledTouchSlop
  private var animation: ValueAnimator? = null
  private var velocity: VelocityTracker? = null
  private var downX = 0f
  private var downY = 0f
  private var startOffset = 0
  private var dragging = false

  private fun dp(value: Int) = (value * resources.displayMetrics.density).roundToInt()

  init {
    tray.visibility = INVISIBLE
    tray.importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    addView(tray, LayoutParams(0, LayoutParams.MATCH_PARENT))
  }

  fun update(next: Array<SwipeAction>, background: String, labelColor: String) {
    tray.setBackgroundColor(parseColorOrNull(background) ?: themeColor(tray, android.R.attr.colorBackground, Color.WHITE))
    val color = parseColorOrNull(labelColor) ?: Color.WHITE
    if (actions.contentEquals(next) && textColor == color) return
    if (actions.map { it.id } != next.map { it.id }) close(animated = false)
    actions = next
    textColor = color
    tray.removeAllViews()
    accessibilityActions.forEach { ViewCompat.removeAccessibilityAction(this, it) }
    accessibilityActions.clear()
    next.forEachIndexed { index, action ->
      if (action.systemImage.isNotEmpty()) warnUnsupported("SwipeActionsView.systemImage", "uses the action title")
      val shape = GradientDrawable().apply {
        setColor(parseColorOrNull(action.fill) ?: Color.BLUE)
        cornerRadius = dp(14).toFloat()
      }
      val label = action.accessibilityLabel.ifBlank { action.title }
      accessibilityActions += ViewCompat.addAccessibilityAction(this, label) { _, _ ->
        if (isEnabled) activate(action.id)
        isEnabled
      }
      val button = Button(context).apply {
        text = action.title
        contentDescription = label
        isAllCaps = false
        isSingleLine = true
        ellipsize = TextUtils.TruncateAt.END
        textSize = 13f
        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        setTextColor(parseColorOrNull(action.iconColor) ?: color)
        setPadding(dp(4), 0, dp(4), 0)
        stateListAnimator = null
        backgroundTintList = null
        this.background = RippleDrawable(ColorStateList.valueOf(0x33FFFFFF), shape, null)
        setOnClickListener { if (isOpen) activate(action.id) }
      }
      tray.addView(button, LinearLayout.LayoutParams(0, LayoutParams.MATCH_PARENT, 1f).apply {
        if (index > 0) marginStart = dp(6)
      })
    }
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    val available = (MeasureSpec.getSize(widthMeasureSpec) - dp(48)).coerceAtLeast(0)
    val inset = ((MeasureSpec.getSize(heightMeasureSpec) - dp(48)) / 2).coerceIn(0, dp(6))
    tray.setPadding(dp(6), inset, dp(6), inset)
    tray.layoutParams.width = minOf(dp(82 * actions.size + 6), available)
    super.onMeasure(widthMeasureSpec, heightMeasureSpec)
  }

  // Scroll both the content and the off-screen tray together. Android then hit-tests
  // buttons at their visible position without touching Nitro children's transforms.
  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    super.onLayout(changed, left, top, right, bottom)
    val edge = if (direction > 0) width else -tray.width
    tray.offsetLeftAndRight(edge - tray.left)
    if (changed && isOpen) settle(open = true, animated = false)
  }

  override fun dispatchDraw(canvas: Canvas) {
    val saved = canvas.save()
    canvas.clipRect(scrollX, 0, scrollX + width, height)
    super.dispatchDraw(canvas)
    canvas.restoreToCount(saved)
  }

  override fun onScrollChanged(x: Int, y: Int, oldX: Int, oldY: Int) {
    super.onScrollChanged(x, y, oldX, oldY)
    tray.visibility = if (x == 0) INVISIBLE else VISIBLE
  }

  override fun onInterceptTouchEvent(event: MotionEvent): Boolean =
    dragging || (velocity != null && startOffset != 0)

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    if (!isEnabled) return false
    if (actions.isEmpty() || tray.width == 0) return super.dispatchTouchEvent(event)
    if (event.actionMasked == MotionEvent.ACTION_DOWN) {
      if (!isOpen) openRow?.get()?.close()
      val fromEnd = if (direction > 0) width - event.x else event.x
      if (isOpen && fromEnd < abs(scrollX)) return super.dispatchTouchEvent(event)
      animation?.cancel()
      downX = event.x
      downY = event.y
      startOffset = abs(scrollX)
      velocity = VelocityTracker.obtain()
    }
    val tracker = velocity ?: return super.dispatchTouchEvent(event)
    tracker.addMovement(event)
    val drag = direction * (downX - event.x)
    val raw = startOffset + drag
    val commit = drag >= dp(44) && raw >= maxOf(width * 0.6f, (tray.width + dp(32)).toFloat())

    if (event.actionMasked == MotionEvent.ACTION_MOVE) {
      if (!dragging && maxOf(abs(drag), abs(event.y - downY)) > slop) {
        if (abs(drag) <= abs(event.y - downY) || (startOffset == 0 && drag < 0)) {
          close()
          return super.dispatchTouchEvent(event)
        }
        dragging = true
        parent?.requestDisallowInterceptTouchEvent(true)
      }
      if (dragging) {
        scrollTo(direction * raw.roundToInt().coerceIn(0, tray.width), 0)
        tray.getChildAt(0).isPressed = commit
      }
    }

    // Children receive normal taps and an ACTION_CANCEL when a horizontal drag wins.
    super.dispatchTouchEvent(event)
    if (velocity !== tracker) return true // A child callback reset or detached the row.
    when (event.actionMasked) {
      MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_POINTER_DOWN -> close()
      MotionEvent.ACTION_UP -> {
        tracker.computeCurrentVelocity(1000)
        val speed = -direction * tracker.xVelocity
        val flick = dp(350)
        when {
          !dragging -> close()
          commit && speed >= -flick -> activate(actions.first().id)
          speed > flick || (speed >= -flick && raw > tray.width * 0.4f) -> settle(open = true)
          else -> close()
        }
      }
    }
    return true
  }

  private fun activate(id: String) {
    close()
    onAction?.callOnUI(id)
  }

  fun close(animated: Boolean = true) = settle(open = false, animated = animated)

  private fun settle(open: Boolean, animated: Boolean = true) {
    if (dragging) parent?.requestDisallowInterceptTouchEvent(false)
    dragging = false
    velocity?.recycle()
    velocity = null
    if (open) openRow = WeakReference(this) else if (isOpen) openRow = null
    tray.getChildAt(0)?.isPressed = false
    tray.importantForAccessibility =
      if (open) IMPORTANT_FOR_ACCESSIBILITY_AUTO else IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    animation?.cancel()
    val target = if (open) direction * tray.width else 0
    if (scrollX == target || !animated || isReduceMotionEnabled(context)) {
      scrollTo(target, 0)
      return
    }
    animation = ValueAnimator.ofInt(scrollX, target).apply {
      duration = 200
      interpolator = DecelerateInterpolator()
      addUpdateListener { scrollTo(it.animatedValue as Int, 0) }
      start()
    }
  }

  override fun onDetachedFromWindow() {
    close(animated = false)
    super.onDetachedFromWindow()
  }
}
