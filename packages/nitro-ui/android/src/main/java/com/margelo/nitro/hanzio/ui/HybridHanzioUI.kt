package com.margelo.nitro.hanzio.ui

import android.graphics.Color
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.inputmethod.InputMethodManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.PopupMenu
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

private val warned = mutableSetOf<String>()

/** Says once in the log why nothing shows, because a view can't report it. */
private fun warnUnsupported(name: String, effect: String) {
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
      val popup = PopupMenu(container.context, container)
      items.forEachIndexed { idx, item ->
        val entry = popup.menu.add(0, idx, idx, item.title)
        entry.isEnabled = !item.disabled
      }
      popup.setOnMenuItemClickListener { menuItem ->
        items.getOrNull(menuItem.itemId)?.let { onSelect?.callOnUI(it.id) }
        true
      }
      popup.show()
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
    val popup = PopupMenu(button.context, button)
    items.forEachIndexed { idx, item ->
      val entry = popup.menu.add(0, idx, idx, item.title)
      entry.isEnabled = !item.disabled
    }
    popup.setOnMenuItemClickListener { menuItem ->
      items.getOrNull(menuItem.itemId)?.let { onSelect?.callOnUI(it.id) }
      true
    }
    popup.show()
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
      val view = View(AndroidHost.context)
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
    row.removeAllViews()
    parseColorOrNull(trackColor)?.let { row.setBackgroundColor(it) }
    val activeIdx = selectedIndex.toInt()
    val selBg = parseColorOrNull(selectedColor) ?: Color.LTGRAY
    val activeFg = parseColorOrNull(textColor) ?: Color.BLACK
    val mutedFg = parseColorOrNull(mutedColor) ?: Color.DKGRAY

    labels.forEachIndexed { idx, label ->
      val tv = TextView(row.context).apply {
        text = label
        gravity = Gravity.CENTER
        textSize = if (fontSize > 0) fontSize.toFloat() else 14f
        setTextColor(if (idx == activeIdx) activeFg else mutedFg)
        setBackgroundColor(if (idx == activeIdx) selBg else Color.TRANSPARENT)
        layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f)
        setOnClickListener {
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

  override fun preloadSymbols(symbols: Array<SymbolPreload>) {}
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
    override fun constructor() = HybridHanzioUITools()
  }
}
