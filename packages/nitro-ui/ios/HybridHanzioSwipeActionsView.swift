internal import NitroModules
internal import NitroUIRenderer
internal import QuartzCore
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
      view.reset()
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
  private static let spacing: CGFloat = 6
  private static let buttonWidth: CGFloat = 70

  let contentContainer = UIView()
  private let actionsTray = UIStackView()
  private let panGesture = UIPanGestureRecognizer()
  private let dismissTap = UITapGestureRecognizer()
  // Distances are positive toward the leading edge in either layout direction.
  private var direction: CGFloat { effectiveUserInterfaceLayoutDirection == .rightToLeft ? 1 : -1 }
  private var trayWidth: CGFloat {
    guard !actions.isEmpty else { return 0 }
    let width = CGFloat(actions.count) * (Self.buttonWidth + Self.spacing) + Self.spacing
    return min(width, max(0, bounds.width - 44))
  }
  private var openOffset: CGFloat = 0
  private var panStartOffset: CGFloat = 0

  var actions: [SwipeAction] = [] {
    didSet {
      guard actions != oldValue else { return }
      if actions.map(\.id) != oldValue.map(\.id) { reset() }
      rebuildActions()
    }
  }
  var actionsBackground: String = "" {
    didSet { actionsTray.backgroundColor = hanzioCssColor(actionsBackground) ?? .systemBackground }
  }
  var labelColor: String = "" { didSet { if labelColor != oldValue { rebuildActions() } } }
  var onAction: (any Callback<(String), Void>)?

  override init(frame: CGRect) {
    super.init(frame: frame)
    clipsToBounds = true
    actionsTray.axis = .horizontal
    actionsTray.alignment = .fill
    actionsTray.distribution = .fillEqually
    actionsTray.spacing = Self.spacing
    actionsTray.isLayoutMarginsRelativeArrangement = true
    actionsTray.insetsLayoutMarginsFromSafeArea = false
    actionsTray.backgroundColor = .systemBackground
    actionsTray.accessibilityElementsHidden = true
    actionsTray.alpha = 0
    addSubview(actionsTray)
    addSubview(contentContainer)

    panGesture.addTarget(self, action: #selector(handlePan(_:)))
    panGesture.delegate = self
    panGesture.maximumNumberOfTouches = 1
    contentContainer.addGestureRecognizer(panGesture)
    dismissTap.addTarget(self, action: #selector(dismissActions))
    dismissTap.isEnabled = false
    contentContainer.addGestureRecognizer(dismissTap)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    // Keep a 44pt target on short rows by shrinking the vertical inset first.
    let inset = min(Self.spacing, max(0, (bounds.height - 44) / 2))
    actionsTray.directionalLayoutMargins = NSDirectionalEdgeInsets(
      top: inset, leading: Self.spacing, bottom: inset, trailing: Self.spacing
    )
    if Self.openRow === self { openOffset = trayWidth }
    positionRow()
  }

  private func positionRow() {
    let width = max(trayWidth, openOffset)
    let x = direction < 0 ? bounds.width - width : 0
    actionsTray.frame = CGRect(x: x, y: 0, width: width, height: bounds.height)
    actionsTray.alpha = openOffset > 0 ? 1 : 0
    contentContainer.frame = bounds.offsetBy(dx: direction * openOffset, dy: 0)
  }

  func reset() {
    // A recycled row must never deliver the previous drag to its new action.
    panGesture.isEnabled = false
    panGesture.isEnabled = !actions.isEmpty
    close(animated: false)
  }

  @objc private func dismissActions() {
    close(animated: true)
  }

  func close(animated: Bool, velocity: CGFloat = 0) {
    if Self.openRow === self { Self.openRow = nil }
    setOffset(0, animated: animated, velocity: velocity)
  }

  private func setOffset(_ offset: CGFloat, animated: Bool, velocity: CGFloat = 0) {
    let distance = offset - openOffset
    openOffset = offset
    let open = Self.openRow === self
    dismissTap.isEnabled = open
    actionsTray.isUserInteractionEnabled = open
    actionsTray.accessibilityElementsHidden = !open
    if animated && abs(distance) > 0.5 && !hanzioIsReduceMotionEnabled() {
      UIView.animate(
        withDuration: 0.28,
        delay: 0,
        usingSpringWithDamping: 0.94,
        initialSpringVelocity: min(12, max(0, velocity / distance)),
        options: [.allowUserInteraction, .beginFromCurrentState]
      ) {
        self.positionRow()
      }
    } else {
      if panGesture.state != .changed {
        contentContainer.layer.removeAllAnimations()
        actionsTray.layer.removeAllAnimations()
      }
      positionRow()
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
      button.accessibilityLabel = action.accessibilityLabel.isEmpty ? action.title : action.accessibilityLabel
      var config = UIButton.Configuration.filled()
      config.baseBackgroundColor = hanzioCssColor(action.fill) ?? .systemBlue
      config.cornerStyle = .fixed
      config.background.cornerRadius = 13
      config.contentInsets = NSDirectionalEdgeInsets(top: 4, leading: 4, bottom: 4, trailing: 4)
      config.title = action.title
      config.titleLineBreakMode = .byTruncatingTail
      config.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer {
        var attributes = $0
        attributes.font = UIFontMetrics(forTextStyle: .caption1).scaledFont(
          for: .systemFont(ofSize: 12, weight: .semibold), maximumPointSize: 16
        )
        return attributes
      }
      config.image = action.systemImage.isEmpty ? nil : UIImage(systemName: action.systemImage)
      config.imagePlacement = .top
      config.preferredSymbolConfigurationForImage = UIImage.SymbolConfiguration(pointSize: 15, weight: .medium)
      config.imagePadding = 3
      config.baseForegroundColor = hanzioCssColor(action.iconColor) ?? textTint
      button.configuration = config
      button.titleLabel?.adjustsFontForContentSizeCategory = true
      let actionId = action.id
      button.addAction(UIAction { [weak self] _ in
        guard let self, Self.openRow === self else { return }
        self.close(animated: true)
        self.onAction?.callAndForget(actionId)
      }, for: .touchUpInside)
      actionsTray.addArrangedSubview(button)
    }
    setNeedsLayout()
  }

  override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    guard gestureRecognizer === panGesture else { return super.gestureRecognizerShouldBegin(gestureRecognizer) }
    guard trayWidth > 0 else { return false }
    let velocity = panGesture.velocity(in: self)
    // Leave vertical scrolling and the system's back swipe alone on a closed row.
    return abs(velocity.x) > abs(velocity.y) && (openOffset > 0 || direction * velocity.x > 0)
  }

  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldRequireFailureOf otherGestureRecognizer: UIGestureRecognizer
  ) -> Bool {
    otherGestureRecognizer is UIScreenEdgePanGestureRecognizer
  }

  @objc private func handlePan(_ recognizer: UIPanGestureRecognizer) {
    let drag = direction * recognizer.translation(in: self).x
    let raw = panStartOffset + drag
    switch recognizer.state {
    case .began:
      if Self.openRow !== self { Self.openRow?.close(animated: true) }
      Self.openRow = nil
      let frame = contentContainer.layer.presentation()?.frame ?? contentContainer.frame
      panStartOffset = max(0, direction * frame.minX)
      setOffset(panStartOffset, animated: false)
    case .changed:
      let stretched = trayWidth + max(0, raw - trayWidth) * 0.35
      setOffset(max(0, min(raw, stretched, bounds.width)), animated: false)
    case .cancelled, .failed:
      close(animated: true)
    case .ended:
      let velocity = direction * recognizer.velocity(in: self).x
      // Only deliberate travel beyond the tray commits. A fast flick just reveals it.
      if drag >= 44, raw >= max(bounds.width * 0.6, trayWidth + 32), velocity >= -350,
         let primary = actions.first {
        close(animated: true)
        onAction?.callAndForget(primary.id)
      } else if velocity > 350 || (velocity >= -350 && raw > trayWidth * 0.4) {
        Self.openRow = self
        setOffset(trayWidth, animated: true, velocity: velocity)
      } else {
        close(animated: true, velocity: velocity)
      }
    default:
      break
    }
  }
}
