internal import Foundation
internal import NitroModules
internal import UIKit

/// Native iOS 26 Liquid Glass / thick-material swipe-dismissible toast capsule rendered
/// directly in the key window so it stays visible even above open modal sheets.
@MainActor
final class HanzioToastView: UIVisualEffectView {
  private static weak var current: HanzioToastView?
  private static var token: Int = 0

  private let myToken: Int
  private let toastId: String
  private let isBottom: Bool
  private let onAction: (any Callback<(), Void>)?
  private let onDismiss: (any Callback<(), Void>)?
  private var dismissed = false
  private var autoHideWork: DispatchWorkItem?
  private var remainingDuration: TimeInterval?
  private var timerStartedAt: TimeInterval?

  static func show(
    title: String,
    description: String,
    variant: String,
    durationMs: Double,
    actionTitle: String,
    id: String,
    placement: String,
    onAction: (any Callback<(), Void>)?,
    onDismiss: (any Callback<(), Void>)?
  ) {
    // Deduplicate when a toast with the same non-empty id is already visible.
    if !id.isEmpty, let existing = current, !existing.dismissed, existing.toastId == id {
      return
    }

    token += 1
    let nextToken = token
    if let previous = current {
      previous.evictImmediately()
      current = nil
    }

    guard let window = activeKeyWindow() else { return }
    let isBottom = placement == "bottom"
    let toast = HanzioToastView(
      token: nextToken,
      toastId: id,
      isBottom: isBottom,
      title: title,
      description: description,
      variant: variant,
      actionTitle: actionTitle,
      onAction: onAction,
      onDismiss: onDismiss
    )
    window.addSubview(toast)
    var constraints: [NSLayoutConstraint] = [
      toast.leadingAnchor.constraint(greaterThanOrEqualTo: window.safeAreaLayoutGuide.leadingAnchor, constant: 16),
      toast.trailingAnchor.constraint(lessThanOrEqualTo: window.safeAreaLayoutGuide.trailingAnchor, constant: -16),
      toast.centerXAnchor.constraint(equalTo: window.centerXAnchor),
      toast.widthAnchor.constraint(lessThanOrEqualToConstant: 440),
    ]
    // Reserve room for a readable action without squeezing the message.
    if !actionTitle.isEmpty {
      let width = toast.widthAnchor.constraint(equalTo: window.safeAreaLayoutGuide.widthAnchor, constant: -32)
      width.priority = UILayoutPriority(999)
      constraints.append(width)
    }
    if isBottom {
      // The window's own keyboard guide can have a zero frame. Its content
      // controller tracks the keyboard and falls back to the bottom safe area.
      let keyboard = window.rootViewController?.viewIfLoaded?.keyboardLayoutGuide
      let bottom = keyboard?.topAnchor ?? window.safeAreaLayoutGuide.bottomAnchor
      constraints.append(toast.bottomAnchor.constraint(equalTo: bottom, constant: -12))
    } else {
      // Window safe areas exclude the status bar but include the app's Back button.
      let top = navigationBarBottom(in: window.rootViewController, window: window) ?? 0
      let offset = max(0, top - window.safeAreaInsets.top) + 8
      constraints.append(toast.topAnchor.constraint(equalTo: window.safeAreaLayoutGuide.topAnchor, constant: offset))
    }
    NSLayoutConstraint.activate(constraints)

    current = toast
    let reduceMotion = hanzioIsReduceMotionEnabled()
    let enterOffsetY: CGFloat = isBottom ? 16 : -16
    toast.alpha = 0
    if !reduceMotion {
      toast.transform = CGAffineTransform(translationX: 0, y: enterOffsetY).scaledBy(x: 0.96, y: 0.96)
    }

    if reduceMotion {
      UIView.animate(withDuration: 0.16, delay: 0, options: [.allowUserInteraction]) {
        toast.alpha = 1
      }
    } else {
      UIView.animate(
        withDuration: 0.3,
        delay: 0,
        usingSpringWithDamping: 0.95,
        initialSpringVelocity: 0.4,
        options: [.allowUserInteraction]
      ) {
        toast.alpha = 1
        toast.transform = .identity
      }
    }

    let announcement = description.isEmpty ? title : "\(title). \(description)"
    UIAccessibility.post(notification: .announcement, argument: announcement)

    // `durationMs <= 0` means persistent (no auto-dismiss).
    if durationMs > 0 && durationMs.isFinite {
      let delay = max(0.8, durationMs / 1000.0)
      toast.startTimer(duration: delay)
    }
  }

  static func hide() {
    guard let toast = current else { return }
    token += 1
    current = nil
    toast.cancelTimer()
    let exitY: CGFloat = toast.isBottom ? 16 : -16
    toast.dismissAnimated(translation: CGPoint(x: 0, y: exitY), notify: false)
  }

  private static func activeKeyWindow() -> UIWindow? {
    UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap(\.windows)
      .first { $0.isKeyWindow }
  }

  private static func navigationBarBottom(in controller: UIViewController?, window: UIWindow) -> CGFloat? {
    guard let controller, controller.viewIfLoaded?.window === window else { return nil }
    if let presented = controller.presentedViewController {
      return navigationBarBottom(in: presented, window: window)
    }
    if let navigation = controller as? UINavigationController, !navigation.isNavigationBarHidden {
      let bar = navigation.navigationBar
      return bar.convert(bar.bounds, to: window).maxY
    }
    for child in controller.children.reversed() {
      if let bottom = navigationBarBottom(in: child, window: window) { return bottom }
    }
    return nil
  }

  private init(
    token: Int,
    toastId: String,
    isBottom: Bool,
    title: String,
    description: String,
    variant: String,
    actionTitle: String,
    onAction: (any Callback<(), Void>)?,
    onDismiss: (any Callback<(), Void>)?
  ) {
    self.myToken = token
    self.toastId = toastId
    self.isBottom = isBottom
    self.onAction = onAction
    self.onDismiss = onDismiss
    super.init(effect: nil)

    if #available(iOS 26.0, *) {
      effect = UIGlassEffect()
      contentView.backgroundColor = UIColor.systemBackground.withAlphaComponent(0.55)
    } else {
      effect = UIBlurEffect(style: .systemThickMaterial)
    }
    translatesAutoresizingMaskIntoConstraints = false
    layer.cornerRadius = 26
    layer.cornerCurve = .continuous
    clipsToBounds = true

    let symbolName: String
    let symbolTint: UIColor
    switch variant {
    case "success":
      symbolName = "checkmark.circle.fill"
      symbolTint = .systemGreen
    case "danger":
      symbolName = "exclamationmark.triangle.fill"
      symbolTint = .systemRed
    default:
      symbolName = "info.circle.fill"
      symbolTint = .tintColor
    }

    let icon = UIImageView(
      image: UIImage(
        systemName: symbolName,
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 20, weight: .semibold)
      )
    )
    icon.tintColor = symbolTint
    icon.tintAdjustmentMode = .normal
    icon.setContentHuggingPriority(.required, for: .horizontal)
    icon.setContentCompressionResistancePriority(.required, for: .horizontal)

    let textStack = UIStackView()
    textStack.axis = .vertical
    textStack.spacing = 2

    let titleLabel = UILabel()
    titleLabel.text = title
    titleLabel.font = UIFontMetrics(forTextStyle: .subheadline).scaledFont(for: .systemFont(ofSize: 14, weight: .semibold))
    titleLabel.adjustsFontForContentSizeCategory = true
    titleLabel.textColor = .label
    titleLabel.numberOfLines = 3
    textStack.addArrangedSubview(titleLabel)

    if !description.isEmpty {
      let descLabel = UILabel()
      descLabel.text = description
      descLabel.font = .preferredFont(forTextStyle: .footnote)
      descLabel.adjustsFontForContentSizeCategory = true
      descLabel.textColor = .label.withAlphaComponent(0.72)
      descLabel.numberOfLines = 2
      textStack.addArrangedSubview(descLabel)
    }

    let row = UIStackView(arrangedSubviews: [icon, textStack])
    row.axis = .horizontal
    row.alignment = .center
    row.spacing = 12
    row.translatesAutoresizingMaskIntoConstraints = false

    if !actionTitle.isEmpty {
      var config = UIButton.Configuration.gray()
      config.title = actionTitle
      config.cornerStyle = .capsule
      config.baseForegroundColor = .label
      config.contentInsets = NSDirectionalEdgeInsets(top: 6, leading: 14, bottom: 6, trailing: 14)
      let actionFont = UIFontMetrics(forTextStyle: .footnote).scaledFont(
        for: .systemFont(ofSize: 13, weight: .semibold), maximumPointSize: 22
      )
      config.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer {
        var attrs = $0
        attrs.font = actionFont
        return attrs
      }
      let button = UIButton(
        configuration: config,
        primaryAction: UIAction { [weak self] _ in
          guard let self else { return }
          self.onAction?.callAndForget(())
          let exitY: CGFloat = self.isBottom ? 16 : -16
          self.dismissAnimated(translation: CGPoint(x: 0, y: exitY), notify: true)
        }
      )
      button.setContentHuggingPriority(.required, for: .horizontal)
      button.setContentCompressionResistancePriority(.required, for: .horizontal)
      button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
      row.addArrangedSubview(button)
    }

    contentView.addSubview(row)
    let verticalInset: CGFloat = actionTitle.isEmpty ? 10 : 6
    NSLayoutConstraint.activate([
      row.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 16),
      row.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: actionTitle.isEmpty ? -18 : -10),
      row.topAnchor.constraint(equalTo: contentView.topAnchor, constant: verticalInset),
      row.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -verticalInset),
      row.heightAnchor.constraint(greaterThanOrEqualToConstant: 34),
    ])

    let pan = UIPanGestureRecognizer(target: self, action: #selector(handlePan(_:)))
    addGestureRecognizer(pan)
    let tap = UITapGestureRecognizer(target: self, action: #selector(handleTap))
    addGestureRecognizer(tap)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  private func startTimer(duration: TimeInterval) {
    cancelTimer()
    let clamped = max(0.05, duration)
    remainingDuration = clamped
    timerStartedAt = ProcessInfo.processInfo.systemUptime
    let expectedToken = myToken
    let work = DispatchWorkItem { [weak self] in
      guard let self, Self.token == expectedToken, !self.dismissed else { return }
      let exitY: CGFloat = self.isBottom ? 16 : -16
      self.dismissAnimated(translation: CGPoint(x: 0, y: exitY), notify: true)
    }
    autoHideWork = work
    DispatchQueue.main.asyncAfter(deadline: .now() + clamped, execute: work)
  }

  private func pauseTimer() {
    guard let remaining = remainingDuration, let startedAt = timerStartedAt else { return }
    autoHideWork?.cancel()
    autoHideWork = nil
    let elapsed = ProcessInfo.processInfo.systemUptime - startedAt
    remainingDuration = max(0.2, remaining - elapsed)
    timerStartedAt = nil
  }

  private func resumeTimer() {
    guard !dismissed, autoHideWork == nil, let remaining = remainingDuration else { return }
    startTimer(duration: remaining)
  }

  private func cancelTimer() {
    autoHideWork?.cancel()
    autoHideWork = nil
    timerStartedAt = nil
  }

  private func evictImmediately() {
    guard !dismissed else { return }
    dismissed = true
    cancelTimer()
    onDismiss?.callAndForget(())
    removeFromSuperview()
  }

  @objc private func handleTap() {
    let exitY: CGFloat = isBottom ? 16 : -16
    dismissAnimated(translation: CGPoint(x: 0, y: exitY), notify: true)
  }

  @objc private func handlePan(_ recognizer: UIPanGestureRecognizer) {
    let translation = recognizer.translation(in: superview)
    switch recognizer.state {
    case .began:
      pauseTimer()
    case .changed:
      // Allow horizontal swipe or dismiss-direction vertical flick; rubber-band the opposite direction.
      let dy: CGFloat
      if isBottom {
        dy = translation.y > 0 ? translation.y : translation.y * 0.25
      } else {
        dy = translation.y < 0 ? translation.y : translation.y * 0.25
      }
      transform = CGAffineTransform(translationX: translation.x, y: dy).scaledBy(x: 0.995, y: 0.995)
    case .ended, .cancelled:
      let velocity = recognizer.velocity(in: superview)
      let dismissedVertically = isBottom
        ? (translation.y > bounds.height * 0.4 || velocity.y > 550)
        : (translation.y < -bounds.height * 0.4 || velocity.y < -550)
      let dismissedHorizontally = abs(translation.x) > bounds.width * 0.3 || abs(velocity.x) > 750
      if recognizer.state == .ended && (dismissedHorizontally || dismissedVertically) {
        let target: CGPoint
        let exitDuration: TimeInterval
        if abs(translation.x) > abs(translation.y) && dismissedHorizontally {
          let dir: CGFloat = translation.x < 0 ? -1 : 1
          target = CGPoint(x: dir * bounds.width, y: 0)
          let remaining = max(24, bounds.width - abs(translation.x))
          exitDuration = min(0.18, max(0.11, TimeInterval(remaining / max(abs(velocity.x), 1))))
        } else {
          let targetY = isBottom ? bounds.height + 24 : -bounds.height - 24
          target = CGPoint(x: 0, y: targetY)
          let remaining = max(24, abs(targetY - translation.y))
          exitDuration = min(0.18, max(0.11, TimeInterval(remaining / max(abs(velocity.y), 1))))
        }
        dismissAnimated(translation: target, notify: true, duration: exitDuration)
      } else {
        if hanzioIsReduceMotionEnabled() {
          transform = .identity
        } else {
          let dist = max(1, hypot(translation.x, translation.y))
          let speed = hypot(velocity.x, velocity.y)
          let initialVelocity = min(12, speed / dist)
          UIView.animate(
            withDuration: 0.3,
            delay: 0,
            usingSpringWithDamping: 0.94,
            initialSpringVelocity: initialVelocity,
            options: [.allowUserInteraction, .beginFromCurrentState]
          ) {
            self.transform = .identity
          }
        }
        resumeTimer()
      }
    default:
      break
    }
  }

  private func dismissAnimated(translation: CGPoint, notify: Bool, duration: TimeInterval = 0.16) {
    guard !dismissed else { return }
    dismissed = true
    cancelTimer()
    if Self.current === self { Self.current = nil }
    if notify { onDismiss?.callAndForget(()) }
    let reduceMotion = hanzioIsReduceMotionEnabled()
    UIView.animate(
      withDuration: reduceMotion ? 0.12 : duration,
      delay: 0,
      options: [.curveEaseIn, .beginFromCurrentState],
      animations: {
        self.alpha = 0
        if !reduceMotion {
          self.transform = CGAffineTransform(translationX: translation.x, y: translation.y)
            .scaledBy(x: 0.97, y: 0.97)
        }
      },
      completion: { _ in self.removeFromSuperview() }
    )
  }
}
