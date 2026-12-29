internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

final class HybridHanzioSwipeActionsView: HybridHanzioSwipeActionsViewSpec {
  typealias AllowedChildrenType = any View

  let view = SwipeActionsHostView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var actions: [SwipeAction] = [] {
    didSet { view.actions = actions }
  }

  var actionsBackground: String = "" {
    didSet { view.actionsBackground = actionsBackground }
  }

  var labelColor: String = "" {
    didSet { view.labelColor = labelColor }
  }

  var resetKey: String = "" {
    didSet {
      guard resetKey != oldValue else { return }
      view.close(animated: false)
    }
  }

  func close() throws {
    view.close(animated: true)
  }

  func setOnAction(listener: (any Callback<(String), Void>)?) throws {
    view.onAction = listener
  }

  func appendChild(child: any HybridViewSpec) throws {
    view.contentContainer.addSubview(child.view)
    child.parentReference = self
  }

  func insertBefore(child: any HybridViewSpec, beforeChild: any HybridViewSpec) throws {
    if child === beforeChild { return }
    view.contentContainer.insertSubview(child.view, belowSubview: beforeChild.view)
    child.parentReference = self
  }

  func removeChild(child: any HybridViewSpec) throws {
    child.view.removeFromSuperview()
    child.parentReference = nil
  }
}

final class SwipeActionsHostView: UIView, UIGestureRecognizerDelegate {
  private static weak var openRow: SwipeActionsHostView?
  private static let buttonWidth: CGFloat = 76

  let contentContainer = UIView()
  private let actionsTray = UIStackView()
  private let panGesture = UIPanGestureRecognizer()
  private var openOffset: CGFloat = 0
  private var panStartOffset: CGFloat = 0

  var actions: [SwipeAction] = [] { didSet { rebuildActions() } }
  var actionsBackground: String = "" {
    didSet { actionsTray.backgroundColor = hanzioCssColor(actionsBackground) ?? .clear }
  }
  var labelColor: String = "" { didSet { rebuildActions() } }
  var onAction: (any Callback<(String), Void>)?

  override init(frame: CGRect) {
    super.init(frame: frame)
    clipsToBounds = true
    actionsTray.axis = .horizontal
    actionsTray.alignment = .fill
    actionsTray.distribution = .fillEqually
    addSubview(actionsTray)
    addSubview(contentContainer)

    panGesture.addTarget(self, action: #selector(handlePan(_:)))
    panGesture.delegate = self
    contentContainer.addGestureRecognizer(panGesture)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let trayWidth = CGFloat(actions.count) * Self.buttonWidth
    actionsTray.frame = CGRect(x: bounds.width - trayWidth, y: 0, width: trayWidth, height: bounds.height)
    contentContainer.frame = bounds.offsetBy(dx: openOffset, dy: 0)
  }

  func close(animated: Bool, velocity: CGFloat = 0) {
    if Self.openRow === self { Self.openRow = nil }
    setOffset(0, animated: animated, velocity: velocity)
  }

  private func setOffset(_ offset: CGFloat, animated: Bool, velocity: CGFloat = 0) {
    let distance = max(1, abs(offset - openOffset))
    openOffset = offset
    let update = {
      self.contentContainer.frame = self.bounds.offsetBy(dx: offset, dy: 0)
    }
    if animated && !hanzioIsReduceMotionEnabled() {
      let initialVelocity = min(12, abs(velocity) / distance)
      UIView.animate(
        withDuration: 0.28,
        delay: 0,
        usingSpringWithDamping: 0.94,
        initialSpringVelocity: initialVelocity,
        options: [.allowUserInteraction, .beginFromCurrentState]
      ) {
        update()
      }
    } else {
      update()
    }
  }

  private func rebuildActions() {
    for sub in actionsTray.arrangedSubviews {
      actionsTray.removeArrangedSubview(sub)
      sub.removeFromSuperview()
    }
    let textTint = hanzioCssColor(labelColor) ?? .white
    for action in actions {
      let button = UIButton(type: .system)
      button.backgroundColor = hanzioCssColor(action.fill) ?? .systemBlue
      button.accessibilityLabel = action.accessibilityLabel.isEmpty ? action.title : action.accessibilityLabel
      var config = UIButton.Configuration.plain()
      config.title = action.title
      config.image = action.systemImage.isEmpty ? nil : UIImage(systemName: action.systemImage)
      config.imagePlacement = .top
      config.imagePadding = 4
      config.baseForegroundColor = hanzioCssColor(action.iconColor) ?? textTint
      button.configuration = config
      let actionId = action.id
      button.addAction(UIAction { [weak self] _ in
        self?.close(animated: true)
        self?.onAction?.callAndForget(actionId)
      }, for: .touchUpInside)
      actionsTray.addArrangedSubview(button)
    }
    setNeedsLayout()
  }

  override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    guard gestureRecognizer === panGesture, !actions.isEmpty else { return false }
    let velocity = panGesture.velocity(in: self)
    return abs(velocity.x) > abs(velocity.y)
  }

  @objc private func handlePan(_ recognizer: UIPanGestureRecognizer) {
    let trayWidth = CGFloat(actions.count) * Self.buttonWidth
    guard trayWidth > 0 else { return }

    switch recognizer.state {
    case .began:
      if Self.openRow !== self { Self.openRow?.close(animated: true) }
      panStartOffset = openOffset
    case .changed:
      let dx = recognizer.translation(in: self).x
      let raw = panStartOffset + dx
      let clamped = min(0, max(-trayWidth * 1.35, raw))
      setOffset(clamped, animated: false)
    case .ended, .cancelled:
      let vx = recognizer.velocity(in: self).x
      // Full-swipe triggers the primary (first) action immediately.
      if openOffset < -(bounds.width * 0.55) || (vx < -900 && openOffset < -trayWidth * 0.8),
         let primary = actions.first {
        close(animated: true)
        onAction?.callAndForget(primary.id)
        return
      }
      if openOffset < -trayWidth * 0.4 || vx < -350 {
        Self.openRow = self
        setOffset(-trayWidth, animated: true, velocity: vx)
      } else {
        close(animated: true, velocity: vx)
      }
    default:
      break
    }
  }
}
