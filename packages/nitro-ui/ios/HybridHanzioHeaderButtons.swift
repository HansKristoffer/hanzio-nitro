internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

/// Puts buttons in the navigation bar of the screen that owns `viewController`. The bar draws the
/// glass and morphs it between screens, so this only says which buttons a screen has.
final class HybridHanzioHeaderButtons: HybridHanzioHeaderButtonsSpec {
  typealias AllowedChildrenType = Never

  let view = UIView()
  let layoutNode = LayoutNode()
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []
  private let header = HeaderButtonItems()

  var parentReference: (any HybridViewSpec)? {
    didSet {
      if parentReference == nil, oldValue != nil {
        header.removeAll()
      } else if parentReference != nil {
        header.apply()
      }
    }
  }

  // Set while React builds the screen, so the bar has its buttons before the push starts.
  var viewController: (any HybridViewControllerSpec)? = nil {
    didSet { header.controller = viewController?.viewController }
  }

  var buttons: [HeaderButton] = [] {
    didSet { header.buttons = buttons }
  }

  var tintColor: String = "" {
    didSet { header.tintColor = hanzioCssColor(tintColor) }
  }

  override init() throws {
    try super.init()
    view.isHidden = true
    view.isUserInteractionEnabled = false
  }

  func setOnPress(listener: (any Callback<(String), Void>)?) throws {
    header.onPress = listener
  }

  func setOnSelect(listener: (any Callback<(String, String), Void>)?) throws {
    header.onSelect = listener
  }
}

private final class HeaderButtonItems {
  /// What a bar item is built from. A change here needs a new item, anything else is updated.
  private struct Shape: Equatable {
    let title: String
    let systemImage: String
    let separate: Bool
    let hasMenu: Bool

    init(_ button: HeaderButton) {
      title = button.title
      systemImage = button.systemImage
      separate = button.separate
      hasMenu = !button.menu.isEmpty
    }
  }

  private var items: [String: (shape: Shape, item: UIBarButtonItem)] = [:]
  private weak var configured: UINavigationItem?

  var onPress: (any Callback<(String), Void>)?
  var onSelect: (any Callback<(String, String), Void>)?

  weak var controller: UIViewController? {
    didSet {
      guard controller !== oldValue else { return }
      removeAll()
      apply()
    }
  }

  var buttons: [HeaderButton] = [] {
    didSet { apply() }
  }

  var tintColor: UIColor? {
    didSet { apply() }
  }

  deinit {
    // React can throw a screen away before it is ever shown.
    let mine = items.values.map(\.item)
    guard let configured, !mine.isEmpty else { return }
    DispatchQueue.main.async { Self.take(mine, outOf: configured) }
  }

  func removeAll() {
    if let configured { Self.take(items.values.map(\.item), outOf: configured) }
    items = [:]
    configured = nil
  }

  func apply() {
    guard let controller, !(buttons.isEmpty && items.isEmpty) else { return }
    let bar = controller.navigationItem
    let old = items.values.map(\.item)
    configured = bar

    var next: [String: (shape: Shape, item: UIBarButtonItem)] = [:]
    for button in buttons {
      let shape = Shape(button)
      let kept = items[button.id].flatMap { $0.shape == shape ? $0.item : nil }
      let item = kept ?? makeItem(button)
      style(item, for: button)
      next[button.id] = (shape, item)
    }
    items = next

    let animated = controller.viewIfLoaded?.window != nil
    let left = buttons.filter(\.leading).compactMap { next[$0.id]?.item }
    // UIKit counts from the right edge.
    let right = buttons.filter { !$0.leading }.reversed().compactMap { next[$0.id]?.item }
    let newLeft = left + Self.others(in: bar.leftBarButtonItems, than: old)
    let newRight = right + Self.others(in: bar.rightBarButtonItems, than: old)
    if !left.isEmpty { bar.leftItemsSupplementBackButton = true }
    if newLeft != bar.leftBarButtonItems ?? [] {
      bar.setLeftBarButtonItems(newLeft, animated: animated)
    }
    if newRight != bar.rightBarButtonItems ?? [] {
      bar.setRightBarButtonItems(newRight, animated: animated)
    }
  }

  private func makeItem(_ button: HeaderButton) -> UIBarButtonItem {
    let id = button.id
    let image = button.systemImage.isEmpty ? nil : UIImage(systemName: button.systemImage)
    let title = image == nil ? button.title : nil
    let item: UIBarButtonItem
    if button.menu.isEmpty {
      let action = UIAction(title: button.title, image: image) { [weak self] _ in
        self?.onPress?.callAndForget(id)
      }
      item = UIBarButtonItem(title: title, image: image, primaryAction: action)
    } else {
      // Built when it opens, so it always shows the latest items.
      let menu = UIMenu(children: [
        UIDeferredMenuElement.uncached { [weak self] completion in
          completion(self?.menuElements(for: id) ?? [])
        }
      ])
      item = UIBarButtonItem(title: title, image: image, menu: menu)
    }
    item.accessibilityLabel = button.title
    if #available(iOS 26.0, *) {
      item.identifier = id
      item.sharesBackground = !button.separate
    }
    return item
  }

  private func style(_ item: UIBarButtonItem, for button: HeaderButton) {
    item.isEnabled = !button.disabled
    item.tintColor = button.tintColor.isEmpty ? tintColor : hanzioCssColor(button.tintColor)
    // iOS keeps the color behind a disabled prominent button, which then looks like it works.
    guard button.prominent, !button.disabled else {
      item.style = .plain
      return
    }
    if #available(iOS 26.0, *) {
      item.style = .prominent
    } else {
      item.style = .done
    }
  }

  private func menuElements(for id: String) -> [UIMenuElement] {
    guard let button = buttons.first(where: { $0.id == id }) else { return [] }
    return hanzioMenuSections(button.menu) { [weak self] itemId in
      self?.onSelect?.callAndForget(id, itemId)
    }
  }

  private static func others(
    in current: [UIBarButtonItem]?, than mine: [UIBarButtonItem]
  ) -> [UIBarButtonItem] {
    (current ?? []).filter { item in !mine.contains { $0 === item } }
  }

  private static func take(_ mine: [UIBarButtonItem], outOf bar: UINavigationItem) {
    bar.leftBarButtonItems = others(in: bar.leftBarButtonItems, than: mine)
    bar.rightBarButtonItems = others(in: bar.rightBarButtonItems, than: mine)
  }
}
