package com.margelo.nitro.hanzio.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.drawable.Drawable
import android.os.Build
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.view.Menu
import android.view.View
import android.view.ViewGroup
import android.widget.PopupMenu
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
      rebuild()
    }

  var tint: Int? = null
    set(value) {
      if (field == value) return
      field = value
      rebuild()
    }

  var onPress: Callback<(id: String) -> Unit>? = null
  var onSelect: Callback<(id: String, itemId: String) -> Unit>? = null

  private var toolbar: Toolbar? = null
  private var itemIds: List<Int> = emptyList()
  private var popup: PopupMenu? = null

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    toolbar = findToolbar()
    rebuild()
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
    itemIds.forEach { toolbar?.menu?.removeItem(it) }
    itemIds = emptyList()
  }

  private fun rebuild() {
    val toolbar = toolbar ?: return
    clear()
    val color = tint ?: defaultColor(toolbar.context)
    // The left side belongs to the back button, so "left" buttons only come first.
    val ordered = buttons.sortedByDescending { it.leading }
    itemIds = ordered.map { button -> addButton(toolbar, button, color) }
  }

  private fun addButton(toolbar: Toolbar, button: HeaderButton, color: Int): Int {
    val id = generateViewId()
    val shown = if (button.disabled) (color and 0x00FFFFFF) or (0x61 shl 24) else color
    val icon = PathIcon.parse(button.androidIcon, (24 * resources.displayMetrics.density).toInt(), shown)
    val title = SpannableString(button.title)
    title.setSpan(ForegroundColorSpan(shown), 0, title.length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
    val entry = toolbar.menu.add(Menu.NONE, id, Menu.NONE, title)
    entry.icon = icon
    entry.isEnabled = !button.disabled
    entry.setShowAsAction(android.view.MenuItem.SHOW_AS_ACTION_ALWAYS)
    entry.setOnMenuItemClickListener {
      if (button.menu.isEmpty()) onPress?.callOnUI(button.id) else showMenu(toolbar.findViewById(id) ?: toolbar, button)
      true
    }
    return id
  }

  private fun showMenu(anchor: View, button: HeaderButton) {
    popup?.dismiss()
    val popup = PopupMenu(anchor.context, anchor)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) popup.menu.setGroupDividerEnabled(true)
    val groups = button.menu.map { it.group }.distinct()
    for (item in button.menu.filter { it.parent.isEmpty() }) {
      val group = groups.indexOf(item.group)
      val children = button.menu.filter { it.parent == item.id && item.id.isNotEmpty() }
      if (children.isEmpty()) {
        addItem(popup.menu, group, button, item)
      } else {
        val submenu = popup.menu.addSubMenu(group, Menu.NONE, Menu.NONE, item.title)
        children.forEach { addItem(submenu, Menu.NONE, button, it) }
      }
    }
    popup.show()
    this.popup = popup
  }

  private fun addItem(menu: Menu, group: Int, button: HeaderButton, item: MenuItem) {
    val entry = menu.add(group, Menu.NONE, Menu.NONE, item.title)
    entry.isEnabled = !item.disabled
    entry.isCheckable = item.on
    entry.isChecked = item.on
    entry.setOnMenuItemClickListener {
      onSelect?.callOnUI(button.id, item.id)
      true
    }
  }

  private fun defaultColor(context: Context): Int {
    val attributes = context.obtainStyledAttributes(intArrayOf(android.R.attr.textColorPrimary))
    return try {
      attributes.getColor(0, Color.BLACK)
    } finally {
      attributes.recycle()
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
