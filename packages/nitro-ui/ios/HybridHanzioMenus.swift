internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

final class HybridHanzioContextMenuView: HybridHanzioContextMenuViewSpec {
  typealias AllowedChildrenType = any View

  let view = ContextMenuHostView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var items: [MenuItem] = [] {
    didSet { view.items = items }
  }

  var menuTitle: String = "" {
    didSet { view.menuTitle = menuTitle }
  }

  func setOnSelect(listener: (any Callback<(String), Void>)?) throws {
    view.onSelect = listener
  }
}

final class ContextMenuHostView: UIView, UIContextMenuInteractionDelegate {
  var items: [MenuItem] = [] {
    didSet { if items.isEmpty { interaction?.dismissMenu() } }
  }
  var menuTitle = ""
  var onSelect: (any Callback<(String), Void>)?
  private var interaction: UIContextMenuInteraction?

  override init(frame: CGRect) {
    super.init(frame: frame)
    let interaction = UIContextMenuInteraction(delegate: self)
    addInteraction(interaction)
    self.interaction = interaction
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configurationForMenuAtLocation location: CGPoint
  ) -> UIContextMenuConfiguration? {
    guard !items.isEmpty else { return nil }
    return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { [weak self] _ in
      guard let self else { return nil }
      return UIMenu(
        title: self.menuTitle,
        children: hanzioMenuSections(self.items) { [weak self] id in
          self?.onSelect?.callAndForget(id)
        }
      )
    }
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configuration: UIContextMenuConfiguration,
    highlightPreviewForItemWithIdentifier identifier: any NSCopying
  ) -> UITargetedPreview? {
    targetedPreview()
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configuration: UIContextMenuConfiguration,
    dismissalPreviewForItemWithIdentifier identifier: any NSCopying
  ) -> UITargetedPreview? {
    targetedPreview()
  }

  private func targetedPreview() -> UITargetedPreview? {
    guard window != nil else { return nil }
    let parameters = UIPreviewParameters()
    parameters.visiblePath = UIBezierPath(roundedRect: bounds, cornerRadius: 16)
    return UITargetedPreview(view: self, parameters: parameters)
  }
}

final class HybridHanzioMenuButton: HybridHanzioMenuButtonSpec {
  typealias AllowedChildrenType = Never

  let view = MenuButtonHostView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var items: [MenuItem] = [] {
    didSet { view.items = items }
  }

  var accessibilityTitle: String = "" {
    didSet { view.accessibilityLabel = accessibilityTitle }
  }

  var opensOnLongPress: Bool = false {
    didSet { view.showsMenuAsPrimaryAction = !opensOnLongPress }
  }

  func setOnSelect(listener: (any Callback<(String), Void>)?) throws {
    view.onSelect = listener
  }

  func setOnPress(listener: (any Callback<(), Void>)?) throws {
    view.onPress = listener
  }
}

final class MenuButtonHostView: UIButton {
  var items: [MenuItem] = []
  var onSelect: (any Callback<(String), Void>)?
  var onPress: (any Callback<(), Void>)?

  override init(frame: CGRect) {
    super.init(frame: frame)
    showsMenuAsPrimaryAction = true
    menu = UIMenu(children: [
      UIDeferredMenuElement.uncached { [weak self] completion in
        guard let self else { return completion([]) }
        completion(hanzioMenuSections(self.items) { [weak self] id in self?.onSelect?.callAndForget(id) })
      }
    ])
    addAction(UIAction { [weak self] _ in self?.onPress?.callAndForget(()) }, for: .primaryActionTriggered)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

}

private struct MenuSectionKey: Equatable {
  let group: String
  let section: String
}

/// Builds menu elements grouped by `(group, section)`. A non-empty `group` renders as a titled
/// inline section; a non-empty `section` with an empty `group` renders as an untitled divider.
func hanzioMenuSections(_ items: [MenuItem], select: @escaping (String) -> Void) -> [UIMenuElement] {
  var keys: [MenuSectionKey] = []
  for item in items {
    let key = MenuSectionKey(group: item.group, section: item.section)
    if !keys.contains(key) {
      keys.append(key)
    }
  }
  if keys.count <= 1, let only = keys.first, only.group.isEmpty {
    return hanzioMenuElements(items, select: select)
  }
  return keys.map { key in
    UIMenu(
      title: key.group,
      options: .displayInline,
      children: hanzioMenuElements(
        items.filter { $0.group == key.group && $0.section == key.section },
        select: select
      )
    )
  }
}

/// Builds UIKit `UIMenuElement` hierarchy where any item named as another item's `parent` becomes a submenu.
func hanzioMenuElements(
  _ items: [MenuItem],
  parent: String = "",
  select: @escaping (String) -> Void
) -> [UIMenuElement] {
  let parents = Set(items.map(\.parent))
  return items.filter { $0.parent == parent && $0.id != parent }.map { item in
    let image = item.systemImage.isEmpty ? nil : UIImage(systemName: item.systemImage)
    let subtitle = item.subtitle.isEmpty ? nil : item.subtitle
    if !item.id.isEmpty, parents.contains(item.id) {
      return UIMenu(
        title: item.title,
        subtitle: subtitle,
        image: image,
        children: hanzioMenuElements(items, parent: item.id, select: select)
      )
    }
    var attributes: UIMenuElement.Attributes = []
    if item.destructive { attributes.insert(.destructive) }
    if item.disabled { attributes.insert(.disabled) }
    return UIAction(
      title: item.title,
      subtitle: subtitle,
      image: image,
      attributes: attributes,
      state: item.on ? .on : .off
    ) { _ in
      select(item.id)
    }
  }
}
