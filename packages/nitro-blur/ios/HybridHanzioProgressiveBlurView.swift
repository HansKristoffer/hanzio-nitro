internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import QuartzCore
internal import UIKit

final class HybridHanzioProgressiveBlurView: HybridHanzioProgressiveBlurViewSpec {
  typealias AllowedChildrenType = any View

  let view = HanzioProgressiveBlurHostView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var blurType: String = "regular" {
    didSet { view.blurType = blurType }
  }

  var blurAmount: Double = 20.0 {
    didSet { view.blurAmount = blurAmount }
  }

  // UIKit's blur materials have a fixed radius, so only Android can use this.
  var blurRadius: Double? = nil

  var direction: String = "blurredTopClearBottom" {
    didSet { view.direction = direction }
  }

  var startOffset: Double = 0.0 {
    didSet { view.startOffset = startOffset }
  }

  var downsampleFactor: Double = 4.0

  var reducedTransparencyFallbackColor: Double = Double(0xFFFFFFFF) {
    didSet { view.reducedTransparencyFallbackColor = hanzioBlurColor(rgba: reducedTransparencyFallbackColor) }
  }

  var overlayColor: Double? = nil {
    didSet { view.overlayColor = overlayColor.map { hanzioBlurColor(rgba: $0) } }
  }

  var fadeOverlay: Bool = false {
    didSet { view.fadeOverlay = fadeOverlay }
  }

  var materialTint: Double = 0.0 {
    didSet { view.materialTint = hanzioBlurColor(rgba: materialTint) }
  }

  var materialSaturation: Double = 1.0
  var materialRadius: Double = 20.0

  var colorScheme: String = "system" {
    didSet { view.colorScheme = colorScheme }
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

/// Public-API progressive blur built from stepped `HanzioBlurEffectView` bands masked by
/// `CAGradientLayer`s. Avoids private Core Animation `CAFilter` APIs completely.
final class HanzioProgressiveBlurHostView: UIView {
  private static let bandWeights: [Double] = [0.22, 0.45, 0.72, 1.0]

  private let backdropContainer = UIView()
  private var bandViews: [HanzioBlurEffectView] = []
  private var bandMasks: [CAGradientLayer] = []
  private let tintLayer = CALayer()
  private let tintMask = CAGradientLayer()
  private let fallbackView = UIView()
  private let fallbackMask = CAGradientLayer()
  private let overlayView = UIView()
  private let overlayMask = CAGradientLayer()
  let contentContainer = UIView()
  private var reduceTransparencyObserver: NSObjectProtocol?

  var blurType: String = "regular" {
    didSet { updateEffect() }
  }

  var blurAmount: Double = 20.0 {
    didSet { updateEffect() }
  }

  var colorScheme: String = "system" {
    didSet { updateEffect() }
  }

  var direction: String = "blurredTopClearBottom" {
    didSet { updateMasks() }
  }

  var startOffset: Double = 0.0 {
    didSet { updateMasks() }
  }

  var reducedTransparencyFallbackColor: UIColor = .white {
    didSet { updateEffect() }
  }

  var overlayColor: UIColor? {
    didSet {
      overlayView.backgroundColor = overlayColor ?? .clear
      overlayView.isHidden = overlayColor == nil
    }
  }

  var fadeOverlay: Bool = false {
    didSet { overlayView.layer.mask = fadeOverlay ? overlayMask : nil }
  }

  var materialTint: UIColor = .clear {
    didSet { updateEffect() }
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
    if let reduceTransparencyObserver {
      NotificationCenter.default.removeObserver(reduceTransparencyObserver)
    }
  }

  private func setup() {
    backdropContainer.isUserInteractionEnabled = false
    backdropContainer.clipsToBounds = true
    addSubview(backdropContainer)

    for _ in Self.bandWeights {
      let band = HanzioBlurEffectView(effect: nil)
      band.isUserInteractionEnabled = false
      let mask = CAGradientLayer()
      band.layer.mask = mask
      backdropContainer.addSubview(band)
      bandViews.append(band)
      bandMasks.append(mask)
    }

    tintLayer.mask = tintMask
    backdropContainer.layer.addSublayer(tintLayer)

    fallbackView.isUserInteractionEnabled = false
    fallbackView.isHidden = true
    fallbackView.layer.mask = fallbackMask
    backdropContainer.addSubview(fallbackView)

    overlayView.isUserInteractionEnabled = false
    overlayView.isHidden = true
    overlayView.backgroundColor = .clear
    backdropContainer.addSubview(overlayView)

    contentContainer.backgroundColor = .clear
    addSubview(contentContainer)

    reduceTransparencyObserver = NotificationCenter.default.addObserver(
      forName: UIAccessibility.reduceTransparencyStatusDidChangeNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      self?.updateEffect()
    }

    updateEffect()
    updateMasks()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    backdropContainer.frame = bounds
    hanzioMirrorCorners(from: layer, to: backdropContainer.layer)
    let localBounds = backdropContainer.bounds
    for (idx, band) in bandViews.enumerated() {
      band.frame = localBounds
      bandMasks[idx].frame = localBounds
    }
    tintLayer.frame = localBounds
    tintMask.frame = localBounds
    fallbackView.frame = localBounds
    fallbackMask.frame = localBounds
    overlayView.frame = localBounds
    overlayMask.frame = localBounds
    contentContainer.frame = bounds
    CATransaction.commit()
  }

  private func updateEffect() {
    let reduceTransparency = UIAccessibility.isReduceTransparencyEnabled
    let interfaceStyle = hanzioResolvedInterfaceStyle(for: blurType, colorScheme: colorScheme)
    let style = hanzioBlurStyle(from: blurType)
    let peakIntensity = hanzioBlurIntensity(from: blurAmount)

    if reduceTransparency {
      for band in bandViews { band.isHidden = true }
      tintLayer.isHidden = true
      fallbackView.isHidden = blurAmount <= 0
      fallbackView.backgroundColor = reducedTransparencyFallbackColor
      return
    }

    fallbackView.isHidden = true
    for (idx, band) in bandViews.enumerated() {
      band.isHidden = peakIntensity <= 0
      band.overrideUserInterfaceStyle = interfaceStyle
      band.updateBlur(style: style, intensity: peakIntensity * Self.bandWeights[idx])
    }

    // Subtle progressive tint ramp that fades in as blurAmount increases from 0 to 10.
    let tintScale = CGFloat(min(1.0, max(0.0, blurAmount / 10.0)))
    let resolvedTint = materialTint.resolvedColor(with: traitCollection)
    var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
    resolvedTint.getRed(&r, green: &g, blue: &b, alpha: &a)
    let scaledAlpha = a * tintScale * 0.35
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    tintLayer.isHidden = scaledAlpha <= 0.001
    tintLayer.backgroundColor = UIColor(red: r, green: g, blue: b, alpha: scaledAlpha).cgColor
    CATransaction.commit()
  }

  private func updateMasks() {
    let offset = max(0.0, min(1.0, startOffset))
    let count = Self.bandWeights.count

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    for (idx, mask) in bandMasks.enumerated() {
      // Each successive band covers a tighter portion near the blurred edge so blur intensifies smoothly.
      let bandFraction = Double(idx) / Double(count)
      configureGradientMask(mask, direction: direction, startOffset: offset, bandThreshold: bandFraction)
    }
    configureGradientMask(tintMask, direction: direction, startOffset: offset, bandThreshold: 0.0)
    configureGradientMask(fallbackMask, direction: direction, startOffset: offset, bandThreshold: 0.0)
    configureGradientMask(overlayMask, direction: direction, startOffset: offset, bandThreshold: 0.0)
    CATransaction.commit()
  }

  private func configureGradientMask(
    _ mask: CAGradientLayer,
    direction: String,
    startOffset: Double,
    bandThreshold: Double
  ) {
    let opaque = UIColor.black.cgColor
    let clear = UIColor.clear.cgColor

    switch direction {
    case "blurredBottomClearTop":
      mask.startPoint = CGPoint(x: 0.5, y: 1.0)
      mask.endPoint = CGPoint(x: 0.5, y: 0.0)
      applySingleEdgeStops(mask, opaque: opaque, clear: clear, startOffset: startOffset, bandThreshold: bandThreshold)

    case "blurredLeftToClearRight":
      mask.startPoint = CGPoint(x: 0.0, y: 0.5)
      mask.endPoint = CGPoint(x: 1.0, y: 0.5)
      applySingleEdgeStops(mask, opaque: opaque, clear: clear, startOffset: startOffset, bandThreshold: bandThreshold)

    case "blurredRightToClearLeft":
      mask.startPoint = CGPoint(x: 1.0, y: 0.5)
      mask.endPoint = CGPoint(x: 0.0, y: 0.5)
      applySingleEdgeStops(mask, opaque: opaque, clear: clear, startOffset: startOffset, bandThreshold: bandThreshold)

    case "blurredCenterClearTopAndBottom":
      mask.startPoint = CGPoint(x: 0.5, y: 0.0)
      mask.endPoint = CGPoint(x: 0.5, y: 1.0)
      let inset = min(0.3, startOffset)
      let fadeWidth = 0.2
      let innerShift = bandThreshold * 0.14
      let s0 = min(0.49, inset + innerShift)
      let s1 = min(0.5, s0 + fadeWidth)
      let s2 = max(0.5, 1.0 - s1)
      let s3 = max(0.51, 1.0 - s0)
      mask.colors = [clear, opaque, opaque, clear]
      mask.locations = [
        NSNumber(value: s0),
        NSNumber(value: s1),
        NSNumber(value: s2),
        NSNumber(value: s3),
      ]

    case "blurredTopAndBottomClearCenter":
      mask.startPoint = CGPoint(x: 0.5, y: 0.0)
      mask.endPoint = CGPoint(x: 0.5, y: 1.0)
      let plateau = min(0.3, startOffset)
      let fadeWidth = 0.2 * (1.0 - bandThreshold * 0.55)
      let topEnd = min(0.48, plateau + fadeWidth)
      let bottomStart = max(0.52, 1.0 - topEnd)
      let bottomPlateau = max(bottomStart, 1.0 - plateau)
      mask.colors = [opaque, opaque, clear, clear, opaque, opaque]
      mask.locations = [
        NSNumber(value: 0.0),
        NSNumber(value: plateau),
        NSNumber(value: topEnd),
        NSNumber(value: bottomStart),
        NSNumber(value: bottomPlateau),
        NSNumber(value: 1.0),
      ]

    default: // "blurredTopClearBottom"
      mask.startPoint = CGPoint(x: 0.5, y: 0.0)
      mask.endPoint = CGPoint(x: 0.5, y: 1.0)
      applySingleEdgeStops(mask, opaque: opaque, clear: clear, startOffset: startOffset, bandThreshold: bandThreshold)
    }
  }

  private func applySingleEdgeStops(
    _ mask: CAGradientLayer,
    opaque: CGColor,
    clear: CGColor,
    startOffset: Double,
    bandThreshold: Double
  ) {
    let remaining = max(0.0, 1.0 - startOffset)
    let clearStop = max(startOffset, 1.0 - remaining * bandThreshold * 0.72)
    let plateauStop = min(clearStop, startOffset + remaining * (1.0 - bandThreshold) * 0.08)
    mask.colors = [opaque, opaque, clear]
    mask.locations = [
      NSNumber(value: 0.0),
      NSNumber(value: plateauStop),
      NSNumber(value: clearStop),
    ]
  }
}
