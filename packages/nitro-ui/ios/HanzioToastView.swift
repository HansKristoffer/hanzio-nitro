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
  private let onAction: (any Callback<(), Void>)?
  private let onDismiss: (any Callback<(), Void>)?
  private var autoHideWork: DispatchWorkItem?

  static func show(
    title: String,
    description: String,
    variant: String,
    durationMs: Double,
    actionTitle: String,
    onAction: (any Callback<(), Void>)?,
    onDismiss: (any Callback<(), Void>)?
  ) {
    token += 1
    let nextToken = token
    current?.autoHideWork?.cancel()
    current?.removeFromSuperview()
    current = nil

    guard let window = activeKeyWindow() else { return }
    let toast = HanzioToastView(
      token: nextToken,
      title: title,
      description: description,
      variant: variant,
      actionTitle: actionTitle,
      onAction: onAction,
      onDismiss: onDismiss
    )
    window.addSubview(toast)
    NSLayoutConstraint.activate([
      toast.leadingAnchor.constraint(greaterThanOrEqualTo: window.safeAreaLayoutGuide.leadingAnchor, constant: 16),
      toast.trailingAnchor.constraint(lessThanOrEqualTo: window.safeAreaLayoutGuide.trailingAnchor, constant: -16),
      toast.centerXAnchor.constraint(equalTo: window.centerXAnchor),
      toast.topAnchor.constraint(equalTo: window.safeAreaLayoutGuide.topAnchor, constant: 8),
      toast.widthAnchor.constraint(lessThanOrEqualToConstant: 440),
    ])

    current = toast
    toast.alpha = 0
    toast.transform = CGAffineTransform(translationX: 0, y: -16).scaledBy(x: 0.96, y: 0.96)
    UIView.animate(
      withDuration: 0.28,
      delay: 0,
      usingSpringWithDamping: 0.86,
      initialSpringVelocity: 0.4,
      options: [.allowUserInteraction]
    ) {
      toast.alpha = 1
      toast.transform = .identity
    }

    let announcement = description.isEmpty ? title : "\(title). \(description)"
    UIAccessibility.post(notification: .announcement, argument: announcement)

    let delay = max(0.8, (durationMs > 0 ? durationMs : 3600) / 1000.0)
    let work = DispatchWorkItem { [weak toast] in
      guard let toast, Self.token == nextToken else { return }
      toast.dismissAnimated(translation: CGPoint(x: 0, y: -16), notify: true)
    }
    toast.autoHideWork = work
    DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
  }

  static func hide() {
    guard let toast = current else { return }
    token += 1
    current = nil
    toast.autoHideWork?.cancel()
    toast.dismissAnimated(translation: CGPoint(x: 0, y: -16), notify: false)
  }

  private static func activeKeyWindow() -> UIWindow? {
    UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap(\.windows)
      .first { $0.isKeyWindow }
  }

  private init(
    token: Int,
    title: String,
    description: String,
    variant: String,
    actionTitle: String,
    onAction: (any Callback<(), Void>)?,
    onDismiss: (any Callback<(), Void>)?
  ) {
    self.myToken = token
    self.onAction = onAction
    self.onDismiss = onDismiss
    super.init(effect: nil)

    if #available(iOS 26.0, *) {
      effect = UIGlassEffect()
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
    titleLabel.font = .systemFont(ofSize: 14, weight: .semibold)
    titleLabel.textColor = .label
    titleLabel.numberOfLines = 2
    textStack.addArrangedSubview(titleLabel)

    if !description.isEmpty {
      let descLabel = UILabel()
      descLabel.text = description
      descLabel.font = .systemFont(ofSize: 13, weight: .regular)
      descLabel.textColor = .secondaryLabel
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
      config.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer {
        var attrs = $0
        attrs.font = .systemFont(ofSize: 13, weight: .semibold)
        return attrs
      }
      let button = UIButton(
        configuration: config,
        primaryAction: UIAction { [weak self] _ in
          guard let self else { return }
          self.onAction?.callAndForget(())
          self.dismissAnimated(translation: CGPoint(x: 0, y: -16), notify: true)
        }
      )
      button.setContentHuggingPriority(.required, for: .horizontal)
      button.setContentCompressionResistancePriority(.required, for: .horizontal)
      row.addArrangedSubview(button)
    }

    contentView.addSubview(row)
    NSLayoutConstraint.activate([
      row.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 16),
      row.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: actionTitle.isEmpty ? -18 : -10),
      row.topAnchor.constraint(equalTo: contentView.topAnchor, constant: 10),
      row.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -10),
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

  @objc private func handleTap() {
    dismissAnimated(translation: CGPoint(x: 0, y: -16), notify: true)
  }

  @objc private func handlePan(_ recognizer: UIPanGestureRecognizer) {
    let translation = recognizer.translation(in: superview)
    switch recognizer.state {
    case .changed:
      // Allow horizontal swipe or upward flick; resist downward pull gently.
      let dy = translation.y < 0 ? translation.y : translation.y * 0.25
      transform = CGAffineTransform(translationX: translation.x, y: dy)
    case .ended, .cancelled:
      let velocity = recognizer.velocity(in: superview)
      let dismissed =
        abs(translation.x) > bounds.width * 0.3 || translation.y < -bounds.height * 0.4
        || abs(velocity.x) > 750 || velocity.y < -550
      if dismissed {
        let target: CGPoint = abs(translation.x) > abs(translation.y)
          ? CGPoint(x: translation.x < 0 ? -bounds.width : bounds.width, y: 0)
          : CGPoint(x: 0, y: -bounds.height - 24)
        dismissAnimated(translation: target, notify: true)
      } else {
        UIView.animate(withDuration: 0.22) { self.transform = .identity }
      }
    default:
      break
    }
  }

  private func dismissAnimated(translation: CGPoint, notify: Bool) {
    autoHideWork?.cancel()
    if Self.current === self { Self.current = nil }
    if notify { onDismiss?.callAndForget(()) }
    UIView.animate(
      withDuration: 0.2,
      animations: {
        self.alpha = 0
        self.transform = CGAffineTransform(translationX: translation.x, y: translation.y)
      },
      completion: { _ in self.removeFromSuperview() }
    )
  }
}
