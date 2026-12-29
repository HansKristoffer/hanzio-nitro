package com.margelo.nitro.hanzio.ui

import android.graphics.Color
import android.os.Build
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.view.Menu
import android.view.View
import android.widget.PopupMenu

/** Text in a color, for menu entries that have no text color of their own. */
internal fun coloredText(text: String, color: Int): CharSequence =
  SpannableString(text).apply {
    setSpan(ForegroundColorSpan(color), 0, length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
  }

/** Reads a color from the theme `view` is shown in. */
internal fun themeColor(view: View, attribute: Int, fallback: Int): Int {
  val attributes = view.context.obtainStyledAttributes(intArrayOf(attribute))
  return try {
    attributes.getColor(0, fallback)
  } finally {
    attributes.recycle()
  }
}

/**
 * Opens a menu at `anchor`. As on iOS, each `group` is its own section and an item that others name
 * as their `parent` opens a submenu.
 */
internal fun showNativeMenu(anchor: View, items: Array<MenuItem>, onSelect: (id: String) -> Unit): PopupMenu {
  val popup = PopupMenu(anchor.context, anchor)
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) popup.menu.setGroupDividerEnabled(true)
  val red = themeColor(anchor, android.R.attr.colorError, Color.RED)

  fun add(menu: Menu, group: Int, item: MenuItem) {
    val title = if (item.destructive && !item.disabled) coloredText(item.title, red) else item.title
    val entry = menu.add(group, Menu.NONE, Menu.NONE, title)
    entry.isEnabled = !item.disabled
    entry.isCheckable = item.on
    entry.isChecked = item.on
    entry.setOnMenuItemClickListener {
      onSelect(item.id)
      true
    }
  }

  val groups = items.map { it.group to it.section }.distinct()
  for (item in items.filter { it.parent.isEmpty() }) {
    val group = groups.indexOf(item.group to item.section)
    val children = items.filter { it.parent == item.id && item.id.isNotEmpty() }
    if (children.isEmpty()) {
      add(popup.menu, group, item)
    } else {
      val submenu = popup.menu.addSubMenu(group, Menu.NONE, Menu.NONE, item.title)
      children.forEach { add(submenu, Menu.NONE, it) }
    }
  }
  popup.show()
  return popup
}
