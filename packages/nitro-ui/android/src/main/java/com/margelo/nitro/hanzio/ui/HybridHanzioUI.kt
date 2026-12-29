package com.margelo.nitro.hanzio.ui

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.animation.DecelerateInterpolator
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callOnUI
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.HybridViewController
import com.margelo.nitro.renderer.HybridViewControllerSpec
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState
import kotlin.math.abs

private val warned = mutableSetOf<String>()

/** Says once in the log why nothing shows, because a view can't report it. */
internal fun warnUnsupported(name: String, effect: String) {
  if (warned.add(name)) Log.w("HanzioUI", "$name is not supported on Android yet and $effect")
}

internal fun parseColorOrNull(raw: String): Int? {
  if (raw.isBlank()) return null
  return try {
    Color.parseColor(raw.trim())
  } catch (_: Throwable) {
    null
  }
}

class HybridHanzioModalScreen private constructor(
  container: FrameLayout,
  override val nativeState: ViewState,
  override val viewController: HybridViewControllerSpec,
) : HybridHanzioModalScreenSpec(), NativeView, ViewOperations by nativeState {
  override var presentation: String = "formSheet"
  override var detents: DoubleArray = DoubleArray(0)
  override var showGrabber: Boolean = true
  private var onDismiss: Callback<() -> Unit>? = null

  init {
    nativeState.bind(this)
  }

  override fun setOnDismiss(listener: Callback<() -> Unit>?) {
    onDismiss = listener
  }

  override fun dismiss() {
    onDismiss?.callOnUI()
  }

  companion object : HybridHanzioModalScreenSpec.Companion {
    override fun constructor(): HybridHanzioModalScreen {
      val container = FrameLayout(AndroidHost.context)
      val vc = HybridViewController.constructor()
      return HybridHanzioModalScreen(container, ViewState(container), vc)
    }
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

  init {
    nativeState.bind(this)
    row.orientation = LinearLayout.HORIZONTAL
  }

  override fun setOnSelectionChange(listener: Callback<(index: Double) -> Unit>?) {
    onSelectionChange = listener
  }

  override fun afterUpdate() {
    val density = row.resources.displayMetrics.density
    val pad = (4f * density).toInt()
    row.setPadding(pad, pad, pad, pad)
    row.removeAllViews()
    val trackBg = parseColorOrNull(trackColor)
      ?: if (appearance == "dark") 0xFF272B2F.toInt() else 0xFFE6E3E5.toInt()
    row.background = GradientDrawable().apply {
      setColor(trackBg)
      cornerRadius = 999f * density
    }
    val activeIdx = selectedIndex.toInt()
    val selBg = parseColorOrNull(selectedColor)
      ?: if (appearance == "dark") 0xFF454B52.toInt() else Color.WHITE
    val activeFg = parseColorOrNull(textColor)
      ?: if (appearance == "dark") 0xFFEDEDEE.toInt() else 0xFF2B292A.toInt()
    val mutedFg = parseColorOrNull(mutedColor)
      ?: if (appearance == "dark") 0xFFA4A8AF.toInt() else 0xFF6F6C6E.toInt()

    labels.forEachIndexed { idx, label ->
      val isActive = idx == activeIdx
      val tv = TextView(row.context).apply {
        text = label
        gravity = Gravity.CENTER
        textSize = if (fontSize > 0) fontSize.toFloat() else 14f
        setTypeface(null, if (isActive) Typeface.BOLD else Typeface.NORMAL)
        setTextColor(if (isActive) activeFg else mutedFg)
        background = if (isActive) {
          GradientDrawable().apply {
            setColor(selBg)
            cornerRadius = 999f * density
          }
        } else {
          null
        }
        layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f)
        setOnClickListener {
          if (idx == selectedIndex.toInt()) return@setOnClickListener
          performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
          selectedIndex = idx.toDouble()
          onSelectionChange?.callOnUI(idx.toDouble())
          afterUpdate()
        }
      }
      row.addView(tv)
    }
  }

  companion object : HybridHanzioSegmentedControlViewSpec.Companion {
    override fun constructor(): HybridHanzioSegmentedControlView {
      val view = LinearLayout(AndroidHost.context)
      return HybridHanzioSegmentedControlView(view, ViewState(view))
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

class HybridHanzioSwipeActionsView private constructor(
  container: FrameLayout,
  override val nativeState: ViewState,
) : HybridHanzioSwipeActionsViewSpec(), NativeView, ViewOperations by nativeState {
  override var actions: Array<SwipeAction> = emptyArray()
  override var actionsBackground: String = ""
  override var labelColor: String = ""
  override var resetKey: String = ""
  private var onAction: Callback<(id: String) -> Unit>? = null

  init {
    nativeState.bind(this)
    warnUnsupported("SwipeActionsView", "shows its content without actions")
  }

  override fun close() {}

  override fun setOnAction(listener: Callback<(id: String) -> Unit>?) {
    onAction = listener
  }

  companion object : HybridHanzioSwipeActionsViewSpec.Companion {
    override fun constructor(): HybridHanzioSwipeActionsView {
      val view = FrameLayout(AndroidHost.context)
      return HybridHanzioSwipeActionsView(view, ViewState(view))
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

  override fun showToast(
    title: String,
    description: String,
    variant: String,
    durationMs: Double,
    actionTitle: String,
    onAction: Callback<() -> Unit>?,
    onDismiss: Callback<() -> Unit>?,
  ) {
    mainHandler.post {
      showAndroidToast(title, description, variant, durationMs, actionTitle, onAction, onDismiss)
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
    private var currentToast: View? = null
    private var toastToken = 0
    private var hideRunnable: Runnable? = null

    private fun hideAndroidToast() {
      toastToken += 1
      hideRunnable?.let { mainHandler.removeCallbacks(it) }
      hideRunnable = null
      val view = currentToast ?: return
      currentToast = null
      view.animate()
        .alpha(0f)
        .translationY(-view.height.toFloat() - 24f)
        .setDuration(180)
        .setListener(object : AnimatorListenerAdapter() {
          override fun onAnimationEnd(animation: Animator) {
            (view.parent as? ViewGroup)?.removeView(view)
          }
        })
        .start()
    }

    private fun showAndroidToast(
      title: String,
      description: String,
      variant: String,
      durationMs: Double,
      actionTitle: String,
      onAction: Callback<() -> Unit>?,
      onDismiss: Callback<() -> Unit>?,
    ) {
      val activity = AndroidHost.activity
      val decor = activity.window?.decorView as? ViewGroup ?: return
      val density = activity.resources.displayMetrics.density

      toastToken += 1
      val myToken = toastToken
      hideRunnable?.let { mainHandler.removeCallbacks(it) }
      currentToast?.let { (it.parent as? ViewGroup)?.removeView(it) }
      currentToast = null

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
        else -> if (isDark) 0xFF7F9BFF.toInt() else 0xFF0044FE.toInt()
      }

      val pill = LinearLayout(activity).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        val hPad = (16f * density).toInt()
        val vPad = (12f * density).toInt()
        setPadding(hPad, vPad, hPad, vPad)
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

      fun dismissNow(translationX: Float, translationY: Float, notify: Boolean) {
        if (toastToken != myToken) return
        hideRunnable?.let { mainHandler.removeCallbacks(it) }
        hideRunnable = null
        if (currentToast === pill) currentToast = null
        if (notify) onDismiss?.callOnUI()
        pill.animate()
          .alpha(0f)
          .translationX(translationX)
          .translationY(translationY)
          .setDuration(180)
          .setListener(object : AnimatorListenerAdapter() {
            override fun onAnimationEnd(animation: Animator) {
              (pill.parent as? ViewGroup)?.removeView(pill)
            }
          })
          .start()
      }

      if (actionTitle.isNotEmpty()) {
        val actionBtn = TextView(activity).apply {
          text = actionTitle
          textSize = 13f
          setTypeface(null, Typeface.BOLD)
          setTextColor(Color.WHITE)
          val ahPad = (12f * density).toInt()
          val avPad = (6f * density).toInt()
          setPadding(ahPad, avPad, ahPad, avPad)
          background = GradientDrawable().apply {
            setColor(badgeColor)
            cornerRadius = 999f * density
          }
          layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
          ).apply { marginStart = (12f * density).toInt() }
          setOnClickListener {
            onAction?.callOnUI()
            dismissNow(0f, -24f * density, true)
          }
        }
        pill.addView(actionBtn)
      }

      // Swipe horizontally or upward to dismiss, or tap to dismiss.
      var startX = 0f
      var startY = 0f
      pill.setOnTouchListener { v, ev ->
        when (ev.actionMasked) {
          MotionEvent.ACTION_DOWN -> {
            startX = ev.rawX
            startY = ev.rawY
            true
          }
          MotionEvent.ACTION_MOVE -> {
            val dx = ev.rawX - startX
            val dy = ev.rawY - startY
            v.translationX = dx
            v.translationY = if (dy < 0f) dy else dy * 0.2f
            true
          }
          MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
            val dx = ev.rawX - startX
            val dy = ev.rawY - startY
            val swiped = abs(dx) > v.width * 0.28f || dy < -v.height * 0.4f
            val tapped = abs(dx) < 8f * density && abs(dy) < 8f * density
            if (swiped || tapped) {
              val tx = if (abs(dx) > abs(dy) && swiped) (if (dx < 0f) -v.width.toFloat() else v.width.toFloat()) else 0f
              val ty = if (tx == 0f) -v.height.toFloat() - 24f * density else 0f
              dismissNow(tx, ty, true)
            } else {
              v.animate().translationX(0f).translationY(0f).setDuration(180).start()
            }
            true
          }
          else -> false
        }
      }

      val statusBarHeight = runCatching {
        val resId = activity.resources.getIdentifier("status_bar_height", "dimen", "android")
        if (resId > 0) activity.resources.getDimensionPixelSize(resId) else (28f * density).toInt()
      }.getOrDefault((28f * density).toInt())

      val lp = FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.WRAP_CONTENT,
        Gravity.TOP or Gravity.CENTER_HORIZONTAL,
      ).apply {
        val marginH = (16f * density).toInt()
        setMargins(marginH, statusBarHeight + (10f * density).toInt(), marginH, 0)
      }

      decor.addView(pill, lp)
      currentToast = pill
      pill.alpha = 0f
      pill.translationY = -18f * density
      pill.animate()
        .alpha(1f)
        .translationY(0f)
        .setDuration(220)
        .setInterpolator(DecelerateInterpolator())
        .start()

      val announce = if (description.isEmpty()) title else "$title. $description"
      pill.announceForAccessibility(announce)

      val delayMs = (if (durationMs > 0) durationMs else 3600.0).toLong().coerceAtLeast(800L)
      val runnable = Runnable { dismissNow(0f, -24f * density, true) }
      hideRunnable = runnable
      mainHandler.postDelayed(runnable, delayMs)
    }

    override fun constructor() = HybridHanzioUITools()
  }
}
