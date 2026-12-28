package com.margelo.nitro.hanzio.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.drawable.Drawable
import android.view.Menu
import android.view.View
import android.view.ViewGroup
import android.widget.PopupMenu
import android.widget.TextView
import android.widget.Toolbar
import androidx.core.graphics.PathParser
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callOnUI
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.HybridViewControllerSpec
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState

/** Finds the toolbar that `nitro-ui-navigation` puts above the screen, and fills its menu. */
internal class HeaderButtonsView(context: Context) : View(context) {
  var buttons: Array<HeaderButton> = emptyArray()
    set(value) {
      field = value
      update()
    }

  var tint: Int? = null
    set(value) {
      if (field == value) return
      field = value
      update()
    }

  var onPress: Callback<(id: String) -> Unit>? = null
  var onSelect: Callback<(id: String, itemId: String) -> Unit>? = null

  private var toolbar: Toolbar? = null
  private var entries: List<Entry> = emptyList()
  private var popup: PopupMenu? = null

  private class Entry(val id: String, val viewId: Int)

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    toolbar = findToolbar()
    update()
  }

  override fun onDetachedFromWindow() {
    clear()
    toolbar = null
    super.onDetachedFromWindow()
  }

  private fun findToolbar(): Toolbar? {
    var ancestor = parent
    while (ancestor is ViewGroup) {
      for (i in 0 until ancestor.childCount) {
        (ancestor.getChildAt(i) as? Toolbar)?.let { return it }
      }
      ancestor = ancestor.parent
    }
    return null
  }

  private fun clear() {
    popup?.dismiss()
    popup = null
    entries.forEach { toolbar?.menu?.removeItem(it.viewId) }
    entries = emptyList()
  }

  /** Keeps the entries that are there, so a change doesn't close an open menu. */
  private fun update() {
    val toolbar = toolbar ?: return
    // The left side belongs to the back button, so "left" buttons only come first.
    val ordered = buttons.sortedByDescending { it.leading }
    if (ordered.map { it.id } != entries.map { it.id }) {
      clear()
      entries = ordered.map { addEntry(toolbar, it.id) }
    }
    val color = tint ?: themeColor(toolbar, android.R.attr.textColorPrimary, Color.BLACK)
    ordered.zip(entries) { button, entry -> style(toolbar, entry, button, color) }
  }

  private fun addEntry(toolbar: Toolbar, id: String): Entry {
    val entry = Entry(id, generateViewId())
    val item = toolbar.menu.add(Menu.NONE, entry.viewId, Menu.NONE, "")
    item.setShowAsAction(android.view.MenuItem.SHOW_AS_ACTION_ALWAYS)
    item.setOnMenuItemClickListener {
      press(toolbar, entry)
      true
    }
    return entry
  }

  private fun style(toolbar: Toolbar, entry: Entry, button: HeaderButton, color: Int) {
    val item = toolbar.menu.findItem(entry.viewId) ?: return
    val shown = if (button.disabled) (color and 0x00FFFFFF) or (0x61 shl 24) else color
    item.icon = PathIcon.parse(button.androidIcon, (24 * resources.displayMetrics.density).toInt(), shown)
    item.title = coloredText(button.title, shown)
    item.isEnabled = !button.disabled
    // The platform theme still writes these in capitals, which Android itself stopped doing.
    toolbar.findViewById<TextView>(entry.viewId)?.isAllCaps = false
  }

  private fun press(toolbar: Toolbar, entry: Entry) {
    val button = buttons.find { it.id == entry.id } ?: return
    if (button.menu.isEmpty()) {
      onPress?.callOnUI(button.id)
      return
    }
    popup?.dismiss()
    popup = showNativeMenu(toolbar.findViewById(entry.viewId) ?: toolbar, button.menu) { itemId ->
      onSelect?.callOnUI(button.id, itemId)
    }
  }
}

/** Draws SVG path data from a 24x24 grid. */
private class PathIcon(private val path: Path, private val size: Int, color: Int) : Drawable() {
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color }

  override fun getIntrinsicWidth() = size
  override fun getIntrinsicHeight() = size

  override fun draw(canvas: Canvas) {
    val save = canvas.save()
    canvas.translate(bounds.left.toFloat(), bounds.top.toFloat())
    canvas.scale(bounds.width() / 24f, bounds.height() / 24f)
    canvas.drawPath(path, paint)
    canvas.restoreToCount(save)
  }

  // The color already carries the disabled state.
  override fun setAlpha(alpha: Int) {}

  override fun setColorFilter(filter: ColorFilter?) {
    paint.colorFilter = filter
  }

  @Deprecated("Deprecated in Java")
  override fun getOpacity() = PixelFormat.TRANSLUCENT

  companion object {
    /** Null when there is no usable path, so the header shows the title instead. */
    fun parse(data: String, size: Int, color: Int): PathIcon? {
      if (data.isBlank()) return null
      val path = runCatching { PathParser.createPathFromPathData(data) }.getOrNull() ?: return null
      return PathIcon(path, size, color)
    }
  }
}

class HybridHanzioHeaderButtons private constructor(
  private val header: HeaderButtonsView,
  override val nativeState: ViewState,
) : HybridHanzioHeaderButtonsSpec(), NativeView, ViewOperations by nativeState {
  // Android finds the toolbar through the view tree.
  override var viewController: HybridViewControllerSpec? = null

  override var buttons: Array<HeaderButton> = emptyArray()
    set(value) {
      field = value
      header.buttons = value
    }

  override var tintColor: String = ""
    set(value) {
      field = value
      header.tint = parseColorOrNull(value)
    }

  init {
    nativeState.bind(this)
  }

  override fun setOnPress(listener: Callback<(id: String) -> Unit>?) {
    header.onPress = listener
  }

  override fun setOnSelect(listener: Callback<(id: String, itemId: String) -> Unit>?) {
    header.onSelect = listener
  }

  companion object : HybridHanzioHeaderButtonsSpec.Companion {
    override fun constructor(): HybridHanzioHeaderButtons {
      val view = HeaderButtonsView(AndroidHost.context)
      return HybridHanzioHeaderButtons(view, ViewState(view))
    }
  }
}
