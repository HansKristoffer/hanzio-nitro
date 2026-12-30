// Adapted from expo-blur-drawer © 2026 Mehdi Davoodi. See BlurDrawer.LICENSE.
internal import Foundation
internal import QuartzCore
internal import UIKit

/// A full-width material sets the minimum blur. A second, masked material adds
/// strength towards the menu. Both track the same gesture or spring progress.
final class DrawerBlurView: UIView {
  var maximumRadius: CGFloat = 24 { didSet { update() } }
  var falloff: CGFloat = 0.3 { didSet { update() } }
  var side: DrawerSide = .left { didSet { updateMask() } }

  private let base = UIVisualEffectView()
  private let near = UIVisualEffectView()
  private let gradient = CAGradientLayer()
  private var amount: CGFloat = 0
  private var baseAnimator: UIViewPropertyAnimator?
  private var nearAnimator: UIViewPropertyAnimator?

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
    for view in [base, near] {
      view.frame = bounds
      view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      addSubview(view)
    }
    gradient.colors = [UIColor.black.cgColor, UIColor.black.cgColor, UIColor.clear.cgColor]
    gradient.locations = [0, 0.35, 1]
    near.layer.mask = gradient
    updateMask()
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(rebuildAnimators),
      name: UIApplication.willEnterForegroundNotification,
      object: nil
    )
  }

  deinit {
    NotificationCenter.default.removeObserver(self)
    stopAnimators()
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }

  private func updateMask() {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    gradient.frame = bounds
    gradient.startPoint = CGPoint(x: side == .left ? 0 : 1, y: 0.5)
    gradient.endPoint = CGPoint(x: side == .left ? 1 : 0, y: 0.5)
    CATransaction.commit()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    updateMask()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    // Moving above the keyboard ends UIKit's paused animators.
    rebuildAnimators()
  }

  private func stopAnimators() {
    baseAnimator?.stopAnimation(true)
    nearAnimator?.stopAnimation(true)
    baseAnimator = nil
    nearAnimator = nil
  }

  @objc private func rebuildAnimators() {
    stopAnimators()
    guard window != nil else { return }
    baseAnimator = animator(for: base)
    nearAnimator = animator(for: near)
    update()
  }

  private func animator(for view: UIVisualEffectView) -> UIViewPropertyAnimator {
    view.effect = nil
    let animator = UIViewPropertyAnimator(duration: 1, curve: .linear) { [weak view] in
      view?.effect = UIBlurEffect(style: .systemUltraThinMaterial)
    }
    animator.pausesOnCompletion = true
    animator.pauseAnimation()
    return animator
  }

  func setAmount(_ value: CGFloat) {
    amount = min(max(value, 0), 1)
    update()
  }

  private func update() {
    let peak = amount * min(1, maximumRadius / 24)
    baseAnimator?.fractionComplete = peak * falloff
    nearAnimator?.fractionComplete = peak * (1 - falloff)
  }
}
