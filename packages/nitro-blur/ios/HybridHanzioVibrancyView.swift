internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import QuartzCore
internal import UIKit

final class HybridHanzioVibrancyView: HybridHanzioVibrancyViewSpec {
  typealias AllowedChildrenType = any View

  let view = HanzioVibrancyHostView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var blurType: String = "xlight" {
    didSet { view.blurType = blurType }
  }

  var blurAmount: Double = 10.0 {
    didSet { view.blurAmount = blurAmount }
  }

  var reducedTransparencyFallbackColor: Double = Double(0xFFFFFFFF) {
    didSet { view.reducedTransparencyFallbackColor = hanzioBlurColor(rgba: reducedTransparencyFallbackColor) }
  }

  var materialTint: Double = 0.0
  var materialSaturation: Double = 1.0
  var materialRadius: Double = 20.0

  var colorScheme: String = "system" {
    didSet { view.colorScheme = colorScheme }
  }

  func appendChild(child: any HybridViewSpec) throws {
    view.vibrancyContentView.addSubview(child.view)
    child.parentReference = self
  }

  func insertBefore(child: any HybridViewSpec, beforeChild: any HybridViewSpec) throws {
    if child === beforeChild { return }
    view.vibrancyContentView.insertSubview(child.view, belowSubview: beforeChild.view)
    child.parentReference = self
  }

  func removeChild(child: any HybridViewSpec) throws {
    child.view.removeFromSuperview()
    child.parentReference = nil
  }
}

final class HanzioVibrancyHostView: UIView {
  private let fallbackView = UIView()
  private let blurEffectView = UIVisualEffectView(effect: nil)
  private let vibrancyEffectView = UIVisualEffectView(effect: nil)
  private var animator: UIViewPropertyAnimator?
  private var appliedBlurType: String?
  private var appliedColorScheme: String?
  private var foregroundObserver: NSObjectProtocol?
  private var reduceTransparencyObserver: NSObjectProtocol?
  private var stabilizationDisplayLink: CADisplayLink?
  private var stabilizationFramesRemaining = 0

  var vibrancyContentView: UIView { vibrancyEffectView.contentView }

  var blurType: String = "xlight" {
    didSet { updateEffect() }
  }

  var blurAmount: Double = 10.0 {
    didSet { updateEffect() }
  }

  var colorScheme: String = "system" {
    didSet { updateEffect() }
  }

  var reducedTransparencyFallbackColor: UIColor = .white {
    didSet { rebuildEffect() }
  }

  override init(frame: CGRect) {
    super.init(frame: frame)
    setup()
  }

  required init?(coder: NSCoder) {
    super.init(coder: coder)
    setup()
  }

  deinit {
    stopStabilization()
    animator?.stopAnimation(true)
    if let foregroundObserver {
      NotificationCenter.default.removeObserver(foregroundObserver)
    }
    if let reduceTransparencyObserver {
      NotificationCenter.default.removeObserver(reduceTransparencyObserver)
    }
  }

  private func setup() {
    fallbackView.isUserInteractionEnabled = false
    fallbackView.isHidden = true
    addSubview(fallbackView)

    addSubview(blurEffectView)
    blurEffectView.contentView.addSubview(vibrancyEffectView)

    foregroundObserver = NotificationCenter.default.addObserver(
      forName: UIApplication.willEnterForegroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      self?.rebuildEffect()
    }

    reduceTransparencyObserver = NotificationCenter.default.addObserver(
      forName: UIAccessibility.reduceTransparencyStatusDidChangeNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      self?.rebuildEffect()
    }

    rebuildEffect()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    fallbackView.frame = bounds
    hanzioMirrorCorners(from: layer, to: fallbackView.layer)
    blurEffectView.frame = bounds
    hanzioMirrorCorners(from: layer, to: blurEffectView.layer)
    vibrancyEffectView.frame = blurEffectView.contentView.bounds
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil {
      rebuildEffect()
      startStabilizationIfNeeded()
    } else {
      stopStabilization()
    }
  }

  private func updateEffect() {
    let intensity = hanzioBlurIntensity(from: blurAmount)
    if !UIAccessibility.isReduceTransparencyEnabled,
      blurType == appliedBlurType,
      colorScheme == appliedColorScheme,
      let animator,
      animator.state == .active,
      intensity > 0,
      intensity < 0.999
    {
      animator.fractionComplete = CGFloat(intensity)
      return
    }
    rebuildEffect()
    startStabilizationIfNeeded()
  }

  private func rebuildEffect() {
    appliedBlurType = blurType
    appliedColorScheme = colorScheme
    overrideUserInterfaceStyle = hanzioResolvedInterfaceStyle(
      for: blurType,
      colorScheme: colorScheme
    )

    animator?.stopAnimation(true)
    animator = nil
    blurEffectView.effect = nil
    vibrancyEffectView.effect = nil

    if UIAccessibility.isReduceTransparencyEnabled {
      fallbackView.isHidden = blurAmount <= 0
      fallbackView.backgroundColor = reducedTransparencyFallbackColor
      return
    }

    fallbackView.isHidden = true
    let intensity = hanzioBlurIntensity(from: blurAmount)
    guard intensity > 0 else { return }

    let blur = UIBlurEffect(style: hanzioBlurStyle(from: blurType))
    let vibrancy = UIVibrancyEffect(blurEffect: blur)

    if intensity >= 0.999 {
      blurEffectView.effect = blur
      vibrancyEffectView.effect = vibrancy
      return
    }

    let nextAnimator = UIViewPropertyAnimator(duration: 1.0, curve: .linear) { [weak self] in
      self?.blurEffectView.effect = blur
      self?.vibrancyEffectView.effect = vibrancy
    }
    nextAnimator.pausesOnCompletion = true
    nextAnimator.fractionComplete = CGFloat(intensity)
    animator = nextAnimator
  }

  private func startStabilizationIfNeeded() {
    stopStabilization()
    let intensity = hanzioBlurIntensity(from: blurAmount)
    guard window != nil, !UIAccessibility.isReduceTransparencyEnabled, intensity > 0, intensity < 0.999 else {
      return
    }
    stabilizationFramesRemaining = 3
    let link = CADisplayLink(target: self, selector: #selector(handleStabilizationTick))
    link.add(to: .main, forMode: .common)
    stabilizationDisplayLink = link
  }

  private func stopStabilization() {
    stabilizationDisplayLink?.invalidate()
    stabilizationDisplayLink = nil
    stabilizationFramesRemaining = 0
  }

  @objc private func handleStabilizationTick() {
    guard window != nil, stabilizationFramesRemaining > 0 else {
      stopStabilization()
      return
    }
    rebuildEffect()
    stabilizationFramesRemaining -= 1
    if stabilizationFramesRemaining == 0 {
      stopStabilization()
    }
  }
}
