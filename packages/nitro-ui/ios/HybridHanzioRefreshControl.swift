internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

/// Gives the scroll view around it a `UIRefreshControl`.
final class HybridHanzioRefreshControlView: HybridHanzioRefreshControlViewSpec {
  typealias AllowedChildrenType = Never

  let view = RefreshControlAnchor()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var refreshing = false {
    didSet { view.refreshing = refreshing }
  }

  var tintColor = "" {
    didSet { view.control.tintColor = hanzioCssColor(tintColor) }
  }

  func setOnRefresh(listener: (any Callback<(), Void>)?) throws {
    view.onRefresh = listener
  }
}

final class RefreshControlAnchor: UIView {
  let control = UIRefreshControl()
  var onRefresh: (any Callback<(), Void>)?
  private weak var scrollView: UIScrollView?

  var refreshing = false {
    didSet {
      guard refreshing != control.isRefreshing else { return }
      if refreshing { control.beginRefreshing() } else { control.endRefreshing() }
    }
  }

  init() {
    super.init(frame: .zero)
    isUserInteractionEnabled = false
    control.addAction(UIAction { [weak self] _ in self?.onRefresh?.callAndForget(()) }, for: .valueChanged)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    var ancestor = superview
    while let current = ancestor, !(current is UIScrollView) { ancestor = current.superview }
    let found = ancestor as? UIScrollView
    guard found !== scrollView else { return }
    if scrollView?.refreshControl === control { scrollView?.refreshControl = nil }
    scrollView = found
    guard let found else { return }
    found.refreshControl = control
    // Without this, content shorter than the screen can't be pulled.
    found.alwaysBounceVertical = true
  }
}
