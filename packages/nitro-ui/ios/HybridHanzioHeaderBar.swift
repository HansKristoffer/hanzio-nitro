internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

/// Sets the title size, subtitle and search field on the navigation item of `viewController`.
final class HybridHanzioHeaderBar: HybridHanzioHeaderBarSpec {
  typealias AllowedChildrenType = Never

  let view = HeaderBarView()
  let layoutNode = LayoutNode()
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []
  private var needsApply = false

  var parentReference: (any HybridViewSpec)? {
    didSet {
      if parentReference == nil, oldValue != nil { view.reset() }
    }
  }

  // Set while React builds the screen, so the header has its final height before the push starts.
  var viewController: (any HybridViewControllerSpec)? {
    didSet {
      view.controller = viewController?.viewController
      needsApply = true
    }
  }

  var largeTitle = false {
    didSet { view.largeTitle = largeTitle; needsApply = true }
  }

  var subtitle = "" {
    didSet { view.subtitle = subtitle; needsApply = true }
  }

  var searchPlaceholder = "" {
    didSet { view.searchPlaceholder = searchPlaceholder; needsApply = true }
  }

  func setOnSearchChange(listener: (any Callback<(String), Void>)?) throws {
    view.onSearchChange = listener
  }

  func afterUpdate() throws {
    guard needsApply else { return }
    needsApply = false
    view.apply()
  }
}

final class HeaderBarView: UIView, UISearchResultsUpdating {
  weak var controller: UIViewController?
  var largeTitle = false
  var subtitle = ""
  var searchPlaceholder = ""
  var onSearchChange: (any Callback<(String), Void>)?
  private var search: UISearchController?
  private var lastSearch = ""
  private var didExpand = false
  private var didFinishExpand = false
  private var expandsOnLayout = false

  init() {
    super.init(frame: .zero)
    isHidden = true
    isUserInteractionEnabled = false
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func willMove(toWindow newWindow: UIWindow?) {
    super.willMove(toWindow: newWindow)
    // The navigation controller is only known from here on, and this runs before the first layout.
    if let newWindow { applyLargeTitles(in: newWindow.traitCollection) }
  }

  override func traitCollectionDidChange(_ previous: UITraitCollection?) {
    super.traitCollectionDidChange(previous)
    guard largeTitle, window != nil, let previous,
          previous.preferredContentSizeCategory != traitCollection.preferredContentSizeCategory else { return }
    apply()
    // UIKit can move the title inline but keep the space reserved for the large row.
    controller?.navigationController?.view.setNeedsLayout()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    guard window != nil, largeTitle, !didExpand else { return }
    didExpand = true
    // The scroll view gets its frame later in this pass, just before `layoutSubviews`.
    expandsOnLayout = true
    setNeedsLayout()
    // In case it has no frame by then.
    DispatchQueue.main.async { [weak self] in
      guard let self, !self.didFinishExpand else { return }
      self.expandLargeTitle()
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard expandsOnLayout else { return }
    expandsOnLayout = false
    // Before the first frame is drawn, so the title does not jump from small to large.
    expandLargeTitle()
  }

  /// Starts the screen at its top with the title large.
  ///
  /// The scroll view starts at offset 0, which is already past a large title, so UIKit would open
  /// the screen with the title collapsed.
  private func expandLargeTitle() {
    guard let screen = controller?.view, screen.bounds.width > 0,
          let scrollView = Self.mainScrollView(in: screen) else { return }
    didFinishExpand = true
    // NitroUI's List opts out, and would then start behind the bar and never collapse the title.
    scrollView.contentInsetAdjustmentBehavior = .automatic
    controller?.setContentScrollView(scrollView, for: .top)
    if #available(iOS 26.0, *) {
      scrollView.topEdgeEffect.style = .soft
    }
    scrollView.layoutIfNeeded()
    guard !scrollView.isDragging, scrollView.contentOffset.y <= 0 else { return }
    // Pull down to expand the bar only if the title can grow.
    if controller?.navigationItem.largeTitleDisplayMode == .always {
      scrollView.contentOffset.y = -scrollView.adjustedContentInset.top - 200
    }
    controller?.navigationController?.view.layoutIfNeeded()
    scrollView.contentOffset.y = -scrollView.adjustedContentInset.top
  }

  /// The first vertical scroll view that is as wide as the screen.
  private static func mainScrollView(in screen: UIView) -> UIScrollView? {
    var queue = [screen]
    while !queue.isEmpty {
      let view = queue.removeFirst()
      if let scrollView = view as? UIScrollView, scrollView.bounds.width >= screen.bounds.width {
        return scrollView
      }
      queue.append(contentsOf: view.subviews)
    }
    return nil
  }

  func apply() {
    guard let item = controller?.navigationItem else { return }
    if didExpand, let scrollView = controller?.contentScrollView(for: .top) {
      let wasAtTop = scrollView.contentOffset.y <= -scrollView.adjustedContentInset.top
      // When smaller text makes the entire page fit, UIKit can leave the first
      // row under the bar at offset zero. Preserve the position on longer pages.
      DispatchQueue.main.async { [weak self, weak scrollView] in
        guard let self, window != nil, let scrollView else { return }
        let inset = scrollView.adjustedContentInset
        if wasAtTop || scrollView.contentSize.height + inset.top + inset.bottom <= scrollView.bounds.height {
          expandLargeTitle()
        }
      }
    }
    if #available(iOS 26.0, *) {
      item.subtitle = subtitle.isEmpty ? nil : subtitle
    }
    applySearch(to: item)
    applyLargeTitles(in: traitCollection)
  }

  func reset() {
    guard let item = controller?.navigationItem else { return }
    item.largeTitleDisplayMode = .automatic
    if #available(iOS 26.0, *) { item.subtitle = nil }
    if item.searchController === search { item.searchController = nil }
    search = nil
    lastSearch = ""
    didExpand = false
    didFinishExpand = false
  }

  func updateSearchResults(for searchController: UISearchController) {
    let text = searchController.searchBar.text ?? ""
    // UIKit also calls this when the field gains or loses focus.
    guard text != lastSearch else { return }
    lastSearch = text
    // Filtering a long list can leave every match behind the translucent header.
    // Start the new results at the top, preserving the position on focus changes.
    if searchController.isActive, let scrollView = controller?.contentScrollView(for: .top),
       scrollView.contentOffset.y > -scrollView.adjustedContentInset.top {
      scrollView.contentOffset.y = -scrollView.adjustedContentInset.top
    }
    onSearchChange?.callAndForget(text)
  }

  private func applyLargeTitles(in traits: UITraitCollection) {
    // UIKit's large title stays on one line and clips at accessibility sizes.
    let expand = largeTitle && !traits.preferredContentSizeCategory.isAccessibilityCategory
    controller?.navigationItem.largeTitleDisplayMode = expand ? .always : .never
    // Screens choose with `largeTitleDisplayMode`. The bar only has to allow it.
    if largeTitle { controller?.navigationController?.navigationBar.prefersLargeTitles = true }
  }

  private func applySearch(to item: UINavigationItem) {
    guard !searchPlaceholder.isEmpty else {
      if let search, item.searchController === search { item.searchController = nil }
      search = nil
      return
    }
    let search = self.search ?? makeSearch()
    search.searchBar.placeholder = searchPlaceholder
    guard item.searchController !== search else { return }
    self.search = search
    item.searchController = search
    item.hidesSearchBarWhenScrolling = false
    if #available(iOS 16.0, *) { item.preferredSearchBarPlacement = .stacked }
  }

  private func makeSearch() -> UISearchController {
    let search = UISearchController(searchResultsController: nil)
    search.obscuresBackgroundDuringPresentation = false
    search.searchResultsUpdater = self
    controller?.definesPresentationContext = true
    return search
  }
}
