package com.margelo.nitro.hanzio.ui

import android.content.Context
import android.graphics.Color
import android.view.Menu
import android.view.MenuItem
import android.view.View
import android.view.ViewGroup
import android.widget.SearchView
import android.widget.Toolbar
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callOnUI
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.HybridViewControllerSpec
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState

/** Material Symbols "search", on a 24x24 grid. */
private const val SEARCH_PATH =
  "M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"

/** The toolbar that `nitro-ui-navigation` puts above the screen this view is in. */
internal fun View.findHeaderToolbar(): Toolbar? {
  var ancestor = parent
  while (ancestor is ViewGroup) {
    for (i in 0 until ancestor.childCount) {
      (ancestor.getChildAt(i) as? Toolbar)?.let { return it }
    }
    ancestor = ancestor.parent
  }
  return null
}

/** Puts a subtitle and a search field in the toolbar while it is on screen. */
internal class HeaderBarView(context: Context) : View(context) {
  var subtitle = ""
  var searchPlaceholder = ""
  var onSearchChange: Callback<(text: String) -> Unit>? = null

  private var toolbar: Toolbar? = null
  private var searchItem: MenuItem? = null
  private var lastSearch = ""

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    toolbar = findHeaderToolbar()
    apply()
  }

  override fun onDetachedFromWindow() {
    toolbar?.subtitle = null
    removeSearch()
    toolbar = null
    super.onDetachedFromWindow()
  }

  fun apply() {
    val toolbar = toolbar ?: return
    toolbar.subtitle = subtitle.ifEmpty { null }
    if (searchPlaceholder.isEmpty()) {
      removeSearch()
      return
    }
    val item = searchItem ?: addSearch(toolbar)
    (item.actionView as SearchView).queryHint = searchPlaceholder
    item.title = searchPlaceholder
  }

  private fun addSearch(toolbar: Toolbar): MenuItem {
    val search = SearchView(toolbar.context)
    search.setOnQueryTextListener(object : SearchView.OnQueryTextListener {
      override fun onQueryTextSubmit(query: String): Boolean {
        search.clearFocus()
        return true
      }

      override fun onQueryTextChange(newText: String): Boolean {
        report(newText)
        return true
      }
    })
    val item = toolbar.menu.add(Menu.NONE, generateViewId(), Menu.NONE, "")
    // Android's own `ic_menu_search` is from 2010, and keeps its grey in dark mode.
    val size = (24 * resources.displayMetrics.density).toInt()
    val color = themeColor(toolbar, android.R.attr.textColorPrimary, Color.BLACK)
    item.icon = PathIcon.parse(SEARCH_PATH, size, color)
    item.actionView = search
    item.setShowAsAction(MenuItem.SHOW_AS_ACTION_ALWAYS or MenuItem.SHOW_AS_ACTION_COLLAPSE_ACTION_VIEW)
    searchItem = item
    return item
  }

  private fun removeSearch() {
    val item = searchItem ?: return
    toolbar?.menu?.removeItem(item.itemId)
    searchItem = null
    lastSearch = ""
  }

  private fun report(text: String) {
    if (text == lastSearch) return
    lastSearch = text
    onSearchChange?.callOnUI(text)
  }
}

class HybridHanzioHeaderBar private constructor(
  private val header: HeaderBarView,
  override val nativeState: ViewState,
) : HybridHanzioHeaderBarSpec(), NativeView, ViewOperations by nativeState {
  // Android finds the toolbar through the view tree.
  override var viewController: HybridViewControllerSpec? = null

  // Android toolbars have one title size.
  override var largeTitle: Boolean = false

  override var subtitle: String = ""
    set(value) {
      field = value
      header.subtitle = value
    }

  override var searchPlaceholder: String = ""
    set(value) {
      field = value
      header.searchPlaceholder = value
    }

  init {
    nativeState.bind(this)
  }

  override fun setOnSearchChange(listener: Callback<(text: String) -> Unit>?) {
    header.onSearchChange = listener
  }

  override fun afterUpdate() {
    nativeState.afterUpdate()
    header.apply()
  }

  companion object : HybridHanzioHeaderBarSpec.Companion {
    override fun constructor(): HybridHanzioHeaderBar {
      val view = HeaderBarView(AndroidHost.context)
      return HybridHanzioHeaderBar(view, ViewState(view))
    }
  }
}
