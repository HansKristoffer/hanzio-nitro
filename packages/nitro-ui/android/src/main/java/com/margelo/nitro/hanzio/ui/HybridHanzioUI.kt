package com.margelo.nitro.hanzio.ui

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.content.Context
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Rect
import android.graphics.Shader
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.text.TextUtils
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import android.view.ViewGroup
import android.view.animation.AccelerateInterpolator
import android.view.animation.DecelerateInterpolator
import android.view.animation.PathInterpolator
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toolbar
import androidx.core.graphics.ColorUtils
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callOnUI
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState
import kotlin.math.abs
import kotlin.math.roundToInt

private val warned = mutableSetOf<String>()

/** Says once in the log why nothing shows, because a view can't report it. */
internal fun warnUnsupported(name: String, effect: String) {
  if (warned.add(name)) Log.w("HanzioUI", "$name is not supported on Android yet and $effect")
}

internal fun isReduceMotionEnabled(context: Context = AndroidHost.context): Boolean {
  return try {
    Settings.Global.getFloat(
      context.contentResolver,
      Settings.Global.ANIMATOR_DURATION_SCALE,
      1f,
    ) == 0f
  } catch (_: Throwable) {
    false
  }
}

/**
 * Parses CSS color strings into Android ARGB integers.
 * Supports `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa` (CSS byte order, unlike `Color.parseColor`
 * which treats 8-digit hex as `#AARRGGBB`), `rgb(...)`, `rgba(...)`, and Android named colors.
 */
internal fun parseColorOrNull(raw: String): Int? {
  val trimmed = raw.trim()
  if (trimmed.isEmpty()) return null

  if (trimmed.startsWith("#")) {
    val hex = trimmed.substring(1)
    return when (hex.length) {
      3 -> {
        val v = hex.toLongOrNull(16) ?: return null
        val r = (((v shr 8) and 0xF) * 17).toInt()
        val g = (((v shr 4) and 0xF) * 17).toInt()
        val b = ((v and 0xF) * 17).toInt()
        Color.argb(255, r, g, b)
      }
      4 -> {
        val v = hex.toLongOrNull(16) ?: return null
        val r = (((v shr 12) and 0xF) * 17).toInt()
        val g = (((v shr 8) and 0xF) * 17).toInt()
        val b = (((v shr 4) and 0xF) * 17).toInt()
        val a = ((v and 0xF) * 17).toInt()
        Color.argb(a, r, g, b)
      }
      6 -> {
        val v = hex.toLongOrNull(16) ?: return null
        val r = ((v shr 16) and 0xFF).toInt()
        val g = ((v shr 8) and 0xFF).toInt()
        val b = (v and 0xFF).toInt()
        Color.argb(255, r, g, b)
      }
      8 -> {
        val v = hex.toLongOrNull(16) ?: return null
        val r = ((v shr 24) and 0xFF).toInt()
        val g = ((v shr 16) and 0xFF).toInt()
        val b = ((v shr 8) and 0xFF).toInt()
        val a = (v and 0xFF).toInt()
        Color.argb(a, r, g, b)
      }
      else -> null
    }
  }

  val lower = trimmed.lowercase()
  if ((lower.startsWith("rgb(") || lower.startsWith("rgba(")) && lower.endsWith(")")) {
    val open = lower.indexOf('(')
    val inner = lower.substring(open + 1, lower.length - 1)
    val parts = inner.split(Regex("[,\\s/]+")).filter { it.isNotEmpty() }
    if (parts.size < 3 || parts.size > 4) return null
    val r = parts[0].toDoubleOrNull()?.roundToInt()?.coerceIn(0, 255) ?: return null
    val g = parts[1].toDoubleOrNull()?.roundToInt()?.coerceIn(0, 255) ?: return null
    val b = parts[2].toDoubleOrNull()?.roundToInt()?.coerceIn(0, 255) ?: return null
    val a = if (parts.size == 4) {
      val rawAlpha = parts[3]
      val parsed = if (rawAlpha.endsWith("%")) {
        rawAlpha.dropLast(1).toDoubleOrNull()?.div(100.0)
      } else {
        rawAlpha.toDoubleOrNull()
      } ?: return null
      (parsed * 255.0).roundToInt().coerceIn(0, 255)
    } else {
      255
    }
    return Color.argb(a, r, g, b)
  }

  return try {
    Color.parseColor(trimmed)
  } catch (_: Throwable) {
    null
  }
}

class HybridHanzioContextMenuView private constructor(
  private val container: FrameLayout,
  override val nativeState: ViewState,
) : HybridHanzioContextMenuViewSpec(), NativeView, ViewOperations by nativeState {
  override var items: Array<MenuItem> = emptyArray()
  override var menuTitle: String = ""
  private var onSelect: Callback<(id: String) -> Unit>? = null

  init {
    nativeState.bind(this)
    container.setOnLongClickListener {
      if (items.isEmpty()) return@setOnLongClickListener false
      showNativeMenu(container, items) { onSelect?.callOnUI(it) }
      true
    }
  }

  override fun setOnSelect(listener: Callback<(id: String) -> Unit>?) {
    onSelect = listener
  }

  companion object : HybridHanzioContextMenuViewSpec.Companion {
    override fun constructor(): HybridHanzioContextMenuView {
      val view = FrameLayout(AndroidHost.context)
      return HybridHanzioContextMenuView(view, ViewState(view))
    }
  }
}

class HybridHanzioMenuButton private constructor(
  private val button: View,
  override val nativeState: ViewState,
) : HybridHanzioMenuButtonSpec(), NativeView, ViewOperations by nativeState {
  override var items: Array<MenuItem> = emptyArray()
  override var accessibilityTitle: String = ""
    set(value) {
      field = value
      button.contentDescription = value
    }
  override var opensOnLongPress: Boolean = false
  private var onSelect: Callback<(id: String) -> Unit>? = null
  private var onPress: Callback<() -> Unit>? = null

  private fun showMenu() {
    if (items.isEmpty()) return
    showNativeMenu(button, items) { onSelect?.callOnUI(it) }
  }

  init {
    nativeState.bind(this)
    button.setOnClickListener {
      if (opensOnLongPress) onPress?.callOnUI() else showMenu()
    }
    button.setOnLongClickListener {
      if (opensOnLongPress) {
        showMenu()
        true
      } else {
        false
      }
    }
  }

  override fun setOnSelect(listener: Callback<(id: String) -> Unit>?) {
    onSelect = listener
  }

  override fun setOnPress(listener: Callback<() -> Unit>?) {
    onPress = listener
  }

  companion object : HybridHanzioMenuButtonSpec.Companion {
    override fun constructor(): HybridHanzioMenuButton {
      val view = object : View(AndroidHost.context) {
        // So TalkBack says it's a button.
        override fun getAccessibilityClassName(): CharSequence = Button::class.java.name
      }
      return HybridHanzioMenuButton(view, ViewState(view))
    }
  }
}

class HybridHanzioSymbolIconView private constructor(
  view: FrameLayout,
  override val nativeState: ViewState,
) : HybridHanzioSymbolIconViewSpec(), NativeView, ViewOperations by nativeState {
  override var name: String = ""
  override var size: Double = 20.0
  override var color: String = ""

  init {
    nativeState.bind(this)
    warnUnsupported("SymbolIconView", "stays empty")
  }

  companion object : HybridHanzioSymbolIconViewSpec.Companion {
    override fun constructor(): HybridHanzioSymbolIconView {
      val view = FrameLayout(AndroidHost.context)
      return HybridHanzioSymbolIconView(view, ViewState(view))
    }
  }
}

class HybridHanzioSegmentedControlView private constructor(
  private val container: FrameLayout,
  private val indicator: View,
  private val row: LinearLayout,
  override val nativeState: ViewState,
) : HybridHanzioSegmentedControlViewSpec(), NativeView, ViewOperations by nativeState {
  override var labels: Array<String> = emptyArray()
  override var selectedIndex: Double = -1.0
  override var apportionsSegmentWidthsByContent: Boolean = false
  override var fontSize: Double = 14.0
  override var trackColor: String = ""
  override var selectedColor: String = ""
  override var textColor: String = ""
  override var mutedColor: String = ""
  override var appearance: String = "light"
  private var onSelectionChange: Callback<(index: Double) -> Unit>? = null

  private var renderedLabels: List<String> = emptyList()
  private var renderedApportions = false
  private var indicatorLeft: Int? = null
  private var labelColors = intArrayOf()
  private val labelTransform = Matrix()
  private val segmentViews = mutableListOf<TextView>()

  init {
    nativeState.bind(this)
    val density = container.resources.displayMetrics.density
    val pad = (4f * density).toInt()
    container.setPadding(pad, pad, pad, pad)
    row.orientation = LinearLayout.HORIZONTAL
    container.addView(indicator, FrameLayout.LayoutParams(0, FrameLayout.LayoutParams.MATCH_PARENT))
    container.addView(
      row,
      FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.MATCH_PARENT,
      ),
    )
    row.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
      positionIndicator(animated = false)
    }
  }

  override fun setOnSelectionChange(listener: Callback<(index: Double) -> Unit>?) {
    onSelectionChange = listener
  }

  override fun afterUpdate() {
    nativeState.afterUpdate()
    val density = container.resources.displayMetrics.density
    val trackBg = parseColorOrNull(trackColor)
      ?: if (appearance == "dark") 0xFF272B2F.toInt() else 0xFFE6E3E5.toInt()
    container.background = GradientDrawable().apply {
      setColor(trackBg)
      cornerRadius = 999f * density
    }
    val selBg = parseColorOrNull(selectedColor)
      ?: if (appearance == "dark") 0xFF454B52.toInt() else Color.WHITE
    indicator.background = GradientDrawable().apply {
      setColor(selBg)
      cornerRadius = 999f * density
    }
    val activeFg = parseColorOrNull(textColor)
      ?: if (appearance == "dark") 0xFFEDEDEE.toInt() else 0xFF2B292A.toInt()
    val mutedFg = parseColorOrNull(mutedColor)
      ?: if (appearance == "dark") 0xFFA4A8AF.toInt() else 0xFF6F6C6E.toInt()

    val nextLabels = labels.toList()
    if (nextLabels != renderedLabels || apportionsSegmentWidthsByContent != renderedApportions) {
      renderedLabels = nextLabels
      renderedApportions = apportionsSegmentWidthsByContent
      rebuildSegments()
      indicatorLeft = null
      labelColors = intArrayOf()
    }

    val colors = intArrayOf(mutedFg, activeFg, activeFg, mutedFg)
    if (!colors.contentEquals(labelColors)) {
      labelColors = colors
      // The two hard stops mark the edges of the indicator. Reuse these shaders
      // throughout the slide so the first press doesn't have to prepare them.
      for (label in segmentViews) {
        label.paint.shader = LinearGradient(
          -0.5f, 0f, 1.5f, 0f, colors, floatArrayOf(0.25f, 0.25f, 0.75f, 0.75f),
          Shader.TileMode.CLAMP,
        )
      }
    }

    updateSegmentStyles()
    positionIndicator(animated = row.isLaidOut)
  }

  private fun rebuildSegments() {
    row.removeAllViews()
    segmentViews.clear()
    val density = row.resources.displayMetrics.density
    val hPad = (12f * density).toInt()
    renderedLabels.forEachIndexed { idx, label ->
      val tv = object : TextView(row.context) {
        override fun getAccessibilityClassName(): CharSequence = Button::class.java.name

        override fun onConfigurationChanged(newConfig: Configuration) {
          super.onConfigurationChanged(newConfig)
          updateSegmentSize(this)
        }
      }.apply {
        text = label
        maxLines = 1
        ellipsize = TextUtils.TruncateAt.END
        gravity = Gravity.CENTER
        setPadding(hPad, 0, hPad, 0)
        layoutParams = if (apportionsSegmentWidthsByContent) {
          LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.MATCH_PARENT,
          )
        } else {
          LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f)
        }
        setOnClickListener {
          if (idx == selectedIndex.toInt()) return@setOnClickListener
          performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
          selectedIndex = idx.toDouble()
          updateSegmentStyles()
          positionIndicator(animated = true)
          onSelectionChange?.callOnUI(idx.toDouble())
        }
      }
      segmentViews.add(tv)
      row.addView(tv)
    }
  }

  private fun updateSegmentSize(label: TextView) {
    // Like UISegmentedControl, keep the labels on one line inside the fixed-height track.
    val size = if (fontSize > 0) fontSize.toFloat() else 14f
    val metrics = label.resources.displayMetrics
    val scaled = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, size, metrics)
    label.setTextSize(TypedValue.COMPLEX_UNIT_PX, minOf(scaled, (size + 3f) * metrics.density))
  }

  private fun updateSegmentStyles() {
    val activeIdx = selectedIndex.toInt()
    segmentViews.forEachIndexed { idx, tv ->
      val isActive = idx == activeIdx
      updateSegmentSize(tv)
      tv.setTypeface(null, if (isActive) Typeface.BOLD else Typeface.NORMAL)
      tv.isSelected = isActive
    }
    alignLabelColors()
  }

  // Keep the text legible even as the indicator crosses the middle of a word.
  private fun alignLabelColors() {
    val width = indicator.layoutParams.width.coerceAtLeast(1).toFloat()
    val left = if (indicatorLeft == null) -width else indicator.translationX
    for (label in segmentViews) {
      labelTransform.setScale(width, 1f)
      labelTransform.postTranslate(left - label.left - label.compoundPaddingLeft, 0f)
      label.paint.shader?.setLocalMatrix(labelTransform)
      label.invalidate()
    }
  }

  private fun positionIndicator(animated: Boolean) {
    val activeIdx = selectedIndex.toInt()
    if (activeIdx !in segmentViews.indices) {
      indicator.animate().cancel()
      indicatorLeft = null
      indicator.visibility = View.INVISIBLE
      alignLabelColors()
      return
    }
    val target = segmentViews[activeIdx]
    val targetWidth = target.width
    if (targetWidth <= 0) return

    val lp = indicator.layoutParams
    // Both the controlled value and a layout pass after the typeface change can
    // report the same destination while the slide is still running.
    if (indicatorLeft == target.left && lp.width == targetWidth) return
    val moving = indicatorLeft != null
    indicatorLeft = target.left
    indicator.visibility = View.VISIBLE
    if (lp.width != targetWidth) {
      lp.width = targetWidth
      indicator.layoutParams = lp
    }
    val targetX = target.left.toFloat()
    if (animated && moving && !isReduceMotionEnabled(container.context)) {
      indicator.animate()
        .translationX(targetX)
        .setDuration(220)
        .setInterpolator(DecelerateInterpolator(1.6f))
        .setUpdateListener { alignLabelColors() }
        .start()
    } else {
      indicator.animate().cancel()
      indicator.translationX = targetX
      alignLabelColors()
    }
  }

  companion object : HybridHanzioSegmentedControlViewSpec.Companion {
    override fun constructor(): HybridHanzioSegmentedControlView {
      val ctx = AndroidHost.context
      val container = FrameLayout(ctx)
      val indicator = View(ctx)
      val row = LinearLayout(ctx)
      return HybridHanzioSegmentedControlView(container, indicator, row, ViewState(container))
    }
  }
}

class HybridHanzioActivityIndicatorView private constructor(
  container: FrameLayout,
  private val spinner: ProgressBar,
  override val nativeState: ViewState,
) : HybridHanzioActivityIndicatorViewSpec(), NativeView, ViewOperations by nativeState {
  override var color: String = ""
    set(value) {
      field = value
      parseColorOrNull(value)?.let {
        spinner.indeterminateTintList = android.content.res.ColorStateList.valueOf(it)
      }
    }

  init {
    nativeState.bind(this)
    val lp = FrameLayout.LayoutParams(
      FrameLayout.LayoutParams.WRAP_CONTENT,
      FrameLayout.LayoutParams.WRAP_CONTENT,
      Gravity.CENTER,
    )
    container.addView(spinner, lp)
  }

  companion object : HybridHanzioActivityIndicatorViewSpec.Companion {
    override fun constructor(): HybridHanzioActivityIndicatorView {
      val ctx = AndroidHost.context
      val container = FrameLayout(ctx)
      val spinner = ProgressBar(ctx)
      return HybridHanzioActivityIndicatorView(container, spinner, ViewState(container))
    }
  }
}

class HybridHanzioUITools : HybridHanzioUIToolsSpec() {
  override fun dismissKeyboard() {
    val focused = AndroidHost.activity.currentFocus ?: return
    focused.clearFocus()
    val keyboard = focused.context.getSystemService(InputMethodManager::class.java)
    keyboard.hideSoftInputFromWindow(focused.windowToken, 0)
  }

  override fun warmRenderResources() {}

  override fun preloadSymbols(symbols: Array<SymbolPreload>) {}

  override fun isReduceMotionEnabled(): Boolean =
    com.margelo.nitro.hanzio.ui.isReduceMotionEnabled()

  override fun showToast(
    title: String,
    description: String,
    variant: String,
    durationMs: Double,
    actionTitle: String,
    id: String,
    placement: String,
    onAction: Callback<() -> Unit>?,
    onDismiss: Callback<() -> Unit>?,
  ) {
    mainHandler.post {
      showAndroidToast(
        title,
        description,
        variant,
        durationMs,
        actionTitle,
        id,
        placement,
        onAction,
        onDismiss,
      )
    }
  }

  override fun hideToast() {
    mainHandler.post { hideAndroidToast() }
  }

  override fun presentImageViewer(
    urls: Array<String>,
    selectedIndex: Double,
    title: String,
    onDismiss: Callback<() -> Unit>?,
  ) {
    warnUnsupported("presentImageViewer", "closes at once")
    onDismiss?.callOnUI()
  }

  companion object : HybridHanzioUIToolsSpec.Companion {
    private val mainHandler = Handler(Looper.getMainLooper())
    private var currentToast: ActiveToast? = null
    private var toastToken = 0

    private class ActiveToast(
      val token: Int,
      val id: String,
      val view: View,
      val isBottom: Boolean,
      val onDismiss: Callback<() -> Unit>?,
    ) {
      var dismissed = false
      var hideRunnable: Runnable? = null
      var remainingMs: Long? = null
      var startedAtMs: Long? = null

      fun startTimer(durationMs: Long, onExpire: () -> Unit) {
        cancelTimer()
        val clamped = durationMs.coerceAtLeast(50L)
        remainingMs = clamped
        startedAtMs = SystemClock.uptimeMillis()
        val r = Runnable {
          if (dismissed) return@Runnable
          onExpire()
        }
        hideRunnable = r
        mainHandler.postDelayed(r, clamped)
      }

      fun pauseTimer() {
        val rem = remainingMs ?: return
        val start = startedAtMs ?: return
        hideRunnable?.let { mainHandler.removeCallbacks(it) }
        hideRunnable = null
        val elapsed = SystemClock.uptimeMillis() - start
        remainingMs = (rem - elapsed).coerceAtLeast(200L)
        startedAtMs = null
      }

      fun resumeTimer(onExpire: () -> Unit) {
        if (dismissed || hideRunnable != null) return
        val rem = remainingMs ?: return
        startTimer(rem, onExpire)
      }

      fun cancelTimer() {
        hideRunnable?.let { mainHandler.removeCallbacks(it) }
        hideRunnable = null
        startedAtMs = null
      }
    }

    private fun hideAndroidToast() {
      val active = currentToast ?: return
      toastToken += 1
      currentToast = null
      active.dismissed = true
      active.cancelTimer()
      val view = active.view
      val reduceMotion = com.margelo.nitro.hanzio.ui.isReduceMotionEnabled(view.context)
      val exitY = if (active.isBottom) view.height.toFloat() + 24f else -view.height.toFloat() - 24f
      val anim = view.animate().alpha(0f).setDuration(if (reduceMotion) 120 else 180)
      if (!reduceMotion) anim.translationY(exitY)
      anim.setListener(object : AnimatorListenerAdapter() {
        override fun onAnimationEnd(animation: Animator) {
          (view.parent as? ViewGroup)?.removeView(view)
        }
      }).start()
    }

    private fun showAndroidToast(
      title: String,
      description: String,
      variant: String,
      durationMs: Double,
      actionTitle: String,
      id: String,
      placement: String,
      onAction: Callback<() -> Unit>?,
      onDismiss: Callback<() -> Unit>?,
    ) {
      // Deduplicate when a toast with the same non-empty id is already visible.
      val existing = currentToast
      if (id.isNotEmpty() && existing != null && !existing.dismissed && existing.id == id) {
        return
      }

      val activity = AndroidHost.activity
      val decor = activity.window?.decorView as? ViewGroup ?: return
      val density = activity.resources.displayMetrics.density
      val reduceMotion = com.margelo.nitro.hanzio.ui.isReduceMotionEnabled(activity)

      toastToken += 1
      val myToken = toastToken
      if (existing != null && !existing.dismissed) {
        existing.dismissed = true
        existing.cancelTimer()
        existing.onDismiss?.callOnUI()
        (existing.view.parent as? ViewGroup)?.removeView(existing.view)
      }
      currentToast = null

      val isBottom = placement == "bottom"
      val isDark = (activity.resources.configuration.uiMode and
        android.content.res.Configuration.UI_MODE_NIGHT_MASK) ==
        android.content.res.Configuration.UI_MODE_NIGHT_YES

      val surfaceColor = if (isDark) 0xFF232629.toInt() else Color.WHITE
      val borderColor = if (isDark) 0xFF353A3F.toInt() else 0xFFE6E3E5.toInt()
      val fgColor = if (isDark) 0xFFEDEDEE.toInt() else 0xFF2B292A.toInt()
      val mutedColor = if (isDark) 0xFFA4A8AF.toInt() else 0xFF6F6C6E.toInt()
      val badgeColor = when (variant) {
        "success" -> if (isDark) 0xFF6FCF8A.toInt() else 0xFF2A7D1F.toInt()
        "danger" -> if (isDark) 0xFFFF7B6B.toInt() else 0xFFCC1C20.toInt()
        else -> themeColor(decor, android.R.attr.colorAccent, if (isDark) 0xFF7F9BFF.toInt() else 0xFF0044FE.toInt())
      }

      val pill = LinearLayout(activity).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        val hPad = (16f * density).toInt()
        val vPad = (if (actionTitle.isEmpty()) 12f * density else 4f * density).toInt()
        setPaddingRelative(hPad, vPad, if (actionTitle.isEmpty()) hPad else vPad, vPad)
        elevation = 8f * density
        background = GradientDrawable().apply {
          setColor(surfaceColor)
          cornerRadius = 26f * density
          setStroke((1f * density).toInt().coerceAtLeast(1), borderColor)
        }
      }

      val dot = View(activity).apply {
        val dotSize = (10f * density).toInt()
        layoutParams = LinearLayout.LayoutParams(dotSize, dotSize).apply {
          marginEnd = (12f * density).toInt()
        }
        background = GradientDrawable().apply {
          shape = GradientDrawable.OVAL
          setColor(badgeColor)
        }
      }
      pill.addView(dot)

      val textCol = LinearLayout(activity).apply {
        orientation = LinearLayout.VERTICAL
        layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
      }
      val titleTv = TextView(activity).apply {
        text = title
        textSize = 14f
        setTypeface(null, Typeface.BOLD)
        setTextColor(fgColor)
      }
      textCol.addView(titleTv)
      if (description.isNotEmpty()) {
        val descTv = TextView(activity).apply {
          text = description
          textSize = 13f
          setTextColor(mutedColor)
        }
        textCol.addView(descTv)
      }
      pill.addView(textCol)

      val active = ActiveToast(myToken, id, pill, isBottom, onDismiss)

      fun dismissNow(translationX: Float, translationY: Float, notify: Boolean, durationMs: Long = 160L) {
        if (active.dismissed || toastToken != myToken) return
        active.dismissed = true
        active.cancelTimer()
        if (currentToast === active) currentToast = null
        if (notify) active.onDismiss?.callOnUI()
        val anim = pill.animate()
          .alpha(0f)
          .setDuration(if (reduceMotion) 120L else durationMs)
          .setInterpolator(AccelerateInterpolator(1.2f))
        if (!reduceMotion) {
          anim.translationX(translationX).translationY(translationY).scaleX(0.97f).scaleY(0.97f)
        }
        anim.setListener(object : AnimatorListenerAdapter() {
          override fun onAnimationEnd(animation: Animator) {
            (pill.parent as? ViewGroup)?.removeView(pill)
          }
        }).start()
      }

      val defaultExitY = if (isBottom) 24f * density else -24f * density

      if (actionTitle.isNotEmpty()) {
        val actionBtn = Button(activity).apply {
          text = actionTitle
          isAllCaps = false
          textSize = 13f
          setTypeface(null, Typeface.BOLD)
          val foreground = if (ColorUtils.calculateLuminance(badgeColor) > 0.18) Color.BLACK else Color.WHITE
          setTextColor(foreground)
          val ahPad = (16f * density).toInt()
          val avPad = (6f * density).toInt()
          setPadding(ahPad, avPad, ahPad, avPad)
          minWidth = (56f * density).toInt()
          minHeight = (48f * density).toInt()
          stateListAnimator = null
          val capsule = GradientDrawable().apply {
            setColor(badgeColor)
            cornerRadius = 24f * density
          }
          background = RippleDrawable(ColorStateList.valueOf(ColorUtils.setAlphaComponent(foreground, 38)), capsule, null)
          layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
          ).apply { marginStart = (12f * density).toInt() }
          setOnClickListener {
            onAction?.callOnUI()
            dismissNow(0f, defaultExitY, true)
          }
        }
        pill.addView(actionBtn)
      }

      // Swipe horizontally or in the dismiss vertical direction (with velocity) or tap to dismiss.
      // Pauses auto-dismiss while held and resumes remaining time on snap-back.
      var startX = 0f
      var startY = 0f
      var velocityTracker: VelocityTracker? = null
      pill.setOnTouchListener { v, ev ->
        when (ev.actionMasked) {
          MotionEvent.ACTION_DOWN -> {
            startX = ev.rawX
            startY = ev.rawY
            velocityTracker?.recycle()
            velocityTracker = VelocityTracker.obtain().apply { addMovement(ev) }
            active.pauseTimer()
            if (!reduceMotion) {
              v.animate().scaleX(0.995f).scaleY(0.995f).setDuration(120).start()
            }
            true
          }
          MotionEvent.ACTION_MOVE -> {
            velocityTracker?.addMovement(ev)
            val dx = ev.rawX - startX
            val dy = ev.rawY - startY
            v.translationX = dx
            v.translationY = if (isBottom) {
              if (dy > 0f) dy else dy * 0.25f
            } else {
              if (dy < 0f) dy else dy * 0.25f
            }
            true
          }
          MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
            velocityTracker?.addMovement(ev)
            velocityTracker?.computeCurrentVelocity(1000)
            val vx = velocityTracker?.xVelocity ?: 0f
            val vy = velocityTracker?.yVelocity ?: 0f
            velocityTracker?.recycle()
            velocityTracker = null

            val dx = ev.rawX - startX
            val dy = ev.rawY - startY
            val vxDp = vx / density
            val vyDp = vy / density
            val swipedH = abs(dx) > v.width * 0.28f || abs(vxDp) > 750f
            val swipedV = if (isBottom) {
              dy > v.height * 0.4f || vyDp > 550f
            } else {
              dy < -v.height * 0.4f || vyDp < -550f
            }
            val tapped = abs(dx) < 8f * density && abs(dy) < 8f * density
            if (ev.actionMasked == MotionEvent.ACTION_UP && (swipedH || swipedV || tapped)) {
              val tx = if (abs(dx) > abs(dy) && swipedH) {
                if (dx < 0f) -v.width.toFloat() else v.width.toFloat()
              } else {
                0f
              }
              val ty = if (tx == 0f) {
                if (isBottom) v.height.toFloat() + 24f * density else -v.height.toFloat() - 24f * density
              } else {
                0f
              }
              val remaining = if (tx != 0f) abs(tx - dx) else abs(ty - dy)
              val speed = if (tx != 0f) abs(vx) else abs(vy)
              val exitMs = if (speed > 100f) {
                ((remaining / speed) * 1000f).toLong().coerceIn(110L, 180L)
              } else {
                160L
              }
              dismissNow(tx, ty, true, exitMs)
            } else {
              if (reduceMotion) {
                v.translationX = 0f
                v.translationY = 0f
                v.scaleX = 1f
                v.scaleY = 1f
              } else {
                v.animate()
                  .translationX(0f)
                  .translationY(0f)
                  .scaleX(1f)
                  .scaleY(1f)
                  .setDuration(240)
                  .setInterpolator(PathInterpolator(0.2f, 0f, 0f, 1f))
                  .start()
              }
              active.resumeTimer { dismissNow(0f, defaultExitY, true) }
            }
            true
          }
          else -> false
        }
      }

      val insets = ViewCompat.getRootWindowInsets(decor)?.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime() or WindowInsetsCompat.Type.displayCutout(),
      )

      val lp = FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.WRAP_CONTENT,
        (if (isBottom) Gravity.BOTTOM else Gravity.TOP) or Gravity.CENTER_HORIZONTAL,
      ).apply {
        val marginH = (16f * density).toInt()
        leftMargin = marginH + (insets?.left ?: 0)
        rightMargin = marginH + (insets?.right ?: 0)
        if (isBottom) bottomMargin = (insets?.bottom ?: 0) + (12f * density).toInt()
        else topMargin = maxOf(insets?.top ?: 0, toolbarBottom(decor)) + (8f * density).toInt()
      }

      decor.addView(pill, lp)
      currentToast = active
      pill.alpha = 0f
      if (!reduceMotion) {
        pill.translationY = if (isBottom) 18f * density else -18f * density
      }
      val enterAnim = pill.animate()
        .alpha(1f)
        .setDuration(if (reduceMotion) 140 else 220)
        .setInterpolator(DecelerateInterpolator())
      if (!reduceMotion) enterAnim.translationY(0f)
      enterAnim.start()

      val announce = if (description.isEmpty()) title else "$title. $description"
      pill.announceForAccessibility(announce)

      // `durationMs <= 0` means persistent (no auto-dismiss).
      if (durationMs > 0.0 && durationMs.isFinite()) {
        val delayMs = durationMs.toLong().coerceAtLeast(800L)
        active.startTimer(delayMs) { dismissNow(0f, defaultExitY, true) }
      }
    }

    // The toolbar belongs to navigation, above the screen's root view.
    private fun toolbarBottom(view: View): Int {
      if (view !is ViewGroup || !view.isShown) return 0
      if (view is Toolbar) {
        val bounds = Rect()
        return if (view.getGlobalVisibleRect(bounds)) bounds.bottom else 0
      }
      for (i in view.childCount - 1 downTo 0) {
        val bottom = toolbarBottom(view.getChildAt(i))
        if (bottom > 0) return bottom
      }
      return 0
    }

    override fun constructor() = HybridHanzioUITools()
  }
}
