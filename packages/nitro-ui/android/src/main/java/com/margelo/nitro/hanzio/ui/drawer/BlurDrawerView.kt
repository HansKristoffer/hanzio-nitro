// Adapted from expo-blur-drawer © 2026 Mehdi Davoodi. See BlurDrawer.LICENSE.
package com.margelo.nitro.hanzio.ui

import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.view.Choreographer
import android.view.MotionEvent
import android.view.ViewTreeObserver
import android.view.WindowInsets
import android.view.WindowManager
import android.view.inputmethod.InputMethodManager
import androidx.activity.OnBackPressedCallback
import androidx.activity.findViewTreeOnBackPressedDispatcherOwner
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callOnUI
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NitroViewGroup
import kotlin.math.abs
import kotlin.math.max

/**
 * The app's content with a drawer over it. It owns the gestures and the state. JavaScript only says
 * "open" or "close" and hears where the drawer went.
 */
@SuppressLint("ViewConstructor")
internal class BlurDrawerView(context: Context) : NitroViewGroup(context) {
  var onStateChange: Callback<(Boolean, Double) -> Unit>? = null
  var onTransitionEnd: Callback<(Boolean) -> Unit>? = null
  var onProgress: Callback<(Double) -> Unit>? = null

  private var side = DrawerSide.LEFT
  private var gestureEnabled = true

  /** How far from the side an opening drag may start. Below 0 is anywhere. */
  private var edgeWidthDp = -1f
  private var slideDistanceDp = -1f
  private var blurRadiusDp = 0f
  private var overKeyboard = true
  private var closeOnPressOutside = true

  // region State

  private enum class Phase { RESTING, DRAGGING, SETTLING }

  private var phase = Phase.RESTING
  private var isOpen = false
  private var progress = 0f
  private var hasCommittedProps = false

  /** Counts the changes that started here, so an older `open` prop on its way cannot undo them. */
  private var eventCount = 0
  private var dragStartTravel = 0f

  private var springEnd = 0f
  private var springOffset = 0f
  private var springVelocity = 0f
  private var springStartNanos = 0L

  private val density = resources.displayMetrics.density
  private val contentHost = HostLayout(context)
  private val overlay = DrawerOverlay(context)
  private val blur = ProgressiveBlur(contentHost)
  val slots = listOf(contentHost, overlay.panelHost, overlay.footerHost)
  private var drawerWindow: DrawerWindow? = null
  private val drag = DrawerDrag(this, this)
  private val back = object : OnBackPressedCallback(false) {
    override fun handleOnBackPressed() = close()
  }

  // endregion

  init {
    clipChildren = false
    super.addView(contentHost, -1, generateDefaultLayoutParams())
    super.addView(overlay, -1, generateDefaultLayoutParams())
    overlay.onPressOutside = {
      if (closeOnPressOutside) {
        close()
      }
    }
  }

  // region Layout

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
    contentHost.measure(widthMeasureSpec, heightMeasureSpec)
    if (overlay.parent === this) overlay.measure(widthMeasureSpec, heightMeasureSpec)
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    contentHost.layout(0, 0, r - l, b - t)
    if (overlay.parent === this) {
      overlay.layout(0, 0, r - l, b - t)
    }
    if (changed) {
      // The blur needs the width of the content, which it has only now.
      render(progress)
    }
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    drawerWindow?.requestLayout()
    overlay.slideDistance = slideDistance
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (isOpen) post {
      if (isAttachedToWindow && isOpen) {
        registerBack()
        followKeyboard()
      }
    }
  }

  override fun onDetachedFromWindow() {
    back.remove()
    drag.reset()
    super.onDetachedFromWindow()
    // The screen went away. Nothing may stay behind above the keyboard.
    moveOverlayInline()
    if (phase != Phase.RESTING) {
      rest(if (isOpen) 1f else 0f)
    }
  }

  private val slideDistance: Float
    get() = density * if (slideDistanceDp >= 0) {
      slideDistanceDp
    } else {
      DrawerMotion.defaultSlideDistance(width / density)
    }

  // endregion
  // region Props

  fun configure(options: BlurDrawerOptions) {
    val openProp = options.isOpen
    side = if (options.fromRight) DrawerSide.RIGHT else DrawerSide.LEFT
    gestureEnabled = options.gestureEnabled
    edgeWidthDp = options.edgeWidth.toFloat()
    slideDistanceDp = options.slideDistance.toFloat()
    blurRadiusDp = options.blurRadius.toFloat()
    closeOnPressOutside = options.closeOnPressOutside
    overKeyboard = options.overKeyboard
    overlay.side = side
    overlay.slideDistance = slideDistance
    overlay.slides = !isReduceMotionEnabled(context)
    overlay.setTint(parseColorOrNull(options.tintNear) ?: 0, parseColorOrNull(options.tintFar) ?: 0)
    overlay.panelHost.bottomFade = options.bottomFade.toFloat() * density
    blur.side = side
    blur.falloff = options.blurFalloff.toFloat()
    blur.maximumSigma = blurRadiusDp * density
    if (!overKeyboard) moveOverlayInline()
    if (blurRadiusDp > 0 && Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
      warnUnsupported("BlurDrawer blur", "only the tint is visible on Android 11 and older")
    }

    if (!hasCommittedProps) {
      hasCommittedProps = true
      if (openProp) {
        isOpen = true
        rest(1f)
        raiseAboveKeyboardIfNeeded()
      } else {
        render(0f)
      }
      return
    }
    if (options.eventCount < eventCount || openProp == isOpen) {
      if (isOpen) raiseAboveKeyboardIfNeeded()
      if (phase == Phase.RESTING) {
        render(progress)
      }
      return
    }
    // JavaScript wins over the finger.
    drag.cancel()
    settle(openProp)
  }

  // endregion
  // region Moving

  private val frameCallback = object : Choreographer.FrameCallback {
    override fun doFrame(frameTimeNanos: Long) {
      if (phase != Phase.SETTLING) return
      if (springStartNanos == 0L) {
        // The first frame moves already. Waiting a frame here would show as a pause after the drag.
        springStartNanos = frameTimeNanos - frameIntervalNanos()
      }
      val time = max(0L, frameTimeNanos - springStartNanos) / 1e9f
      val offset = DrawerMotion.springOffset(springOffset, springVelocity, time)
      val velocity = DrawerMotion.springVelocity(springOffset, springVelocity, time)
      if (abs(offset) < 0.0015f && abs(velocity) < 0.02f) {
        val open = isOpen
        rest(springEnd)
        onTransitionEnd?.callOnUI(open)
        return
      }
      progress = max(0f, springEnd + offset)
      render(progress)
      report(progress)
      Choreographer.getInstance().postFrameCallback(this)
    }
  }

  private fun frameIntervalNanos(): Long {
    val rate = display?.refreshRate ?: 60f
    return (1e9f / max(rate, 30f)).toLong()
  }

  /** In progress per second. */
  private val currentVelocity: Float
    get() {
      if (phase != Phase.SETTLING) return 0f
      if (springStartNanos == 0L) return springVelocity
      val time = max(0L, System.nanoTime() - springStartNanos) / 1e9f
      return DrawerMotion.springVelocity(springOffset, springVelocity, time)
    }

  /** Runs the spring from wherever the drawer is. Without a [velocity] it keeps the one it has. */
  private fun settle(open: Boolean, velocity: Float = currentVelocity) {
    if (open) {
      raiseAboveKeyboardIfNeeded()
    } else {
      stopTyping()
    }
    isOpen = open
    springEnd = if (open) 1f else 0f
    springOffset = progress - springEnd
    springVelocity = velocity
    springStartNanos = 0L
    phase = Phase.SETTLING
    show()
    Choreographer.getInstance().removeFrameCallback(frameCallback)
    Choreographer.getInstance().postFrameCallback(frameCallback)
  }

  private fun rest(value: Float) {
    Choreographer.getInstance().removeFrameCallback(frameCallback)
    phase = Phase.RESTING
    progress = value
    render(value)
    show()
    report(value)
    if (value <= 0f) {
      moveOverlayInline()
    }
  }

  private fun render(value: Float) {
    overlay.render(value)
    blur.setAmount(value)
    drawerWindow?.setKeyboardBlur((value.coerceIn(0f, 1f) * blurRadiusDp * density * KEYBOARD_BLUR_SHARE).toInt())
  }

  // Register after the nested navigator so Back dismisses the drawer before popping a screen.
  private fun registerBack() {
    back.remove()
    val dispatcher = findViewTreeOnBackPressedDispatcherOwner()?.onBackPressedDispatcher
      ?: AndroidHost.activity.onBackPressedDispatcher
    dispatcher.addCallback(back)
  }

  /** Matches visibility, touches and accessibility to the state. */
  private fun show() {
    if (isOpen != back.isEnabled) {
      back.isEnabled = isOpen
      if (isOpen && isAttachedToWindow) registerBack() else back.remove()
    }
    val visible = isOpen || progress > 0 || phase != Phase.RESTING
    overlay.visibility = if (visible) VISIBLE else INVISIBLE
    overlay.setMoving(phase != Phase.RESTING)
    if (overlay.acceptsTouches != isOpen) {
      overlay.acceptsTouches = isOpen
      contentHost.importantForAccessibility =
        if (isOpen) IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS else IMPORTANT_FOR_ACCESSIBILITY_AUTO
    }
    drawerWindow?.updateTouchable()
    requestHighFrameRate(phase != Phase.RESTING)
  }

  private fun requestHighFrameRate(on: Boolean) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
      requestedFrameRate =
        if (on) REQUESTED_FRAME_RATE_CATEGORY_HIGH else REQUESTED_FRAME_RATE_CATEGORY_DEFAULT
    }
  }

  private fun report(value: Float) {
    onProgress?.callOnUI(value.toDouble())
  }

  // endregion
  // region Gestures

  internal fun canStartDrag(dx: Float, downX: Float): Boolean {
    if (!gestureEnabled) return false
    if (isOpen || phase == Phase.SETTLING) return true
    val opens = if (side == DrawerSide.LEFT) dx > 0 else dx < 0
    if (!opens) return false
    if (edgeWidthDp < 0) return true
    val edge = edgeWidthDp * density
    return if (side == DrawerSide.LEFT) downX <= edge else downX >= width - edge
  }

  internal fun beginDrag() {
    Choreographer.getInstance().removeFrameCallback(frameCallback)
    raiseAboveKeyboardIfNeeded()
    phase = Phase.DRAGGING
    dragStartTravel = DrawerMotion.travelForProgress(progress, slideDistance, width.toFloat())
    show()
  }

  internal fun drag(travel: Float) {
    if (phase != Phase.DRAGGING) return
    val direction = if (side == DrawerSide.LEFT) 1 else -1
    progress = DrawerMotion.progressForTravel(
      dragStartTravel + travel * direction, slideDistance, width.toFloat()
    )
    render(progress)
    report(progress)
  }

  /** [velocity] is in pixels per second. */
  internal fun endDrag(velocity: Float) {
    if (phase != Phase.DRAGGING) return
    val direction = if (side == DrawerSide.LEFT) 1 else -1
    val speed = velocity * direction / max(slideDistance, 1f)
    changeState(DrawerMotion.shouldOpen(progress, speed), speed)
  }

  internal fun close() {
    if (isOpen && phase != Phase.DRAGGING) {
      changeState(false)
    }
  }

  /** A change that started here and that JavaScript has to hear about. */
  private fun changeState(open: Boolean, velocity: Float = currentVelocity) {
    val changed = open != isOpen
    settle(open, velocity)
    if (changed) {
      eventCount += 1
      onStateChange?.callOnUI(open, eventCount.toDouble())
    }
  }

  override fun onInterceptTouchEvent(event: MotionEvent): Boolean =
    drag.handle(event) || super.onInterceptTouchEvent(event)

  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean {
    // A new touch has been through onInterceptTouchEvent already.
    if (event.actionMasked != MotionEvent.ACTION_DOWN) {
      drag.handle(event)
    }
    return gestureEnabled || isOpen || phase != Phase.RESTING
  }

  override fun requestDisallowInterceptTouchEvent(disallowIntercept: Boolean) {
    if (disallowIntercept) {
      drag.cancel()
    }
    super.requestDisallowInterceptTouchEvent(disallowIntercept)
  }

  // endregion
  // region Over the keyboard

  private fun keyboardHeight(): Int {
    val insets = ViewCompat.getRootWindowInsets(this) ?: return 0
    val type = WindowInsetsCompat.Type.ime()
    return if (insets.isVisible(type)) insets.getInsets(type).bottom else 0
  }

  override fun dispatchApplyWindowInsets(insets: WindowInsets): WindowInsets {
    // Not from in here: this can change the windows, and Android is busy going through the views.
    post { followKeyboard() }
    return super.dispatchApplyWindowInsets(insets)
  }

  private fun followKeyboard() {
    if (!isAttachedToWindow) return
    val window = drawerWindow
    if (window != null) {
      if (!window.isTyping) {
        val height = keyboardHeight()
        if (height == 0) moveOverlayInline() else window.setKeyboardHeight(height)
      }
    } else if (isOpen || phase != Phase.RESTING) {
      // For a field behind the open drawer, like one that gets its focus back when a dialog closes.
      raiseAboveKeyboardIfNeeded()
    }
  }

  private fun raiseAboveKeyboardIfNeeded() {
    if (!overKeyboard || drawerWindow != null) return
    // The keyboard of a field in the drawer belongs above the drawer.
    if (overlay.findFocus()?.onCheckIsTextEditor() == true) return
    val keyboardHeight = keyboardHeight()
    if (keyboardHeight <= 0 || !isAttachedToWindow) return
    val activity = AndroidHost.activity

    super.removeView(overlay)
    val window = DrawerWindow(activity, this, overlay)
    val shown = try {
      window.show(keyboardHeight)
    } catch (_: WindowManager.BadTokenException) {
      // The activity can lose its window while the keyboard is animating.
      window.remove()
      false
    }
    if (shown) {
      drawerWindow = window
      render(progress)
      overlay.viewTreeObserver.addOnGlobalFocusChangeListener(focusListener)
    } else {
      (overlay.parent as? android.view.ViewGroup)?.removeView(overlay)
      attachOverlay()
    }
  }

  /** A keyboard must not stay for a field that is going away. */
  private fun stopTyping() {
    val field = overlay.findFocus() ?: return
    if (field.onCheckIsTextEditor()) {
      inputMethods?.hideSoftInputFromWindow(field.windowToken, 0)
      field.clearFocus()
    }
  }

  private val inputMethods: InputMethodManager?
    get() = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager

  private fun moveOverlayInline() {
    val window = drawerWindow ?: return
    drawerWindow = null
    overlay.viewTreeObserver.removeOnGlobalFocusChangeListener(focusListener)
    window.remove()
    attachOverlay()
  }

  private fun attachOverlay() {
    super.addView(overlay, -1, generateDefaultLayoutParams())
    // Reattach at the current frame before the next layout pass.
    overlay.measure(
      MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY)
    )
    overlay.layout(0, 0, width, height)
  }

  private val focusListener = ViewTreeObserver.OnGlobalFocusChangeListener { _, focused ->
    drawerWindow?.let {
      it.isTyping = focused?.onCheckIsTextEditor() == true
      render(progress)
    }
  }

  // endregion

  private companion object {
    /** The keyboard gets one radius from side to side, so it takes the middle of the range. */
    const val KEYBOARD_BLUR_SHARE = 0.65f
  }
}
