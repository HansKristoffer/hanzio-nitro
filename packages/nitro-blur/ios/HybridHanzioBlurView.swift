internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

final class HybridHanzioBlurView: HybridHanzioBlurViewSpec {
  typealias AllowedChildrenType = any View

  let view = HanzioBlurHostView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var blurType: String = "xlight" {
    didSet { view.blurType = blurType }
  }

  var blurAmount: Double = 10.0 {
    didSet { view.blurAmount = blurAmount }
  }

  var downsampleFactor: Double = 4.0

  var reducedTransparencyFallbackColor: Double = Double(0xFFFFFFFF) {
    didSet { view.reducedTransparencyFallbackColor = hanzioBlurColor(rgba: reducedTransparencyFallbackColor) }
  }

  var overlayColor: Double? = nil {
    didSet { view.overlayColor = overlayColor.map { hanzioBlurColor(rgba: $0) } }
  }

  var materialTint: Double = 0.0
  var materialSaturation: Double = 1.0
  var materialRadius: Double = 20.0

  var ignoreSafeArea: Bool = true {
    didSet { view.ignoreSafeArea = ignoreSafeArea }
  }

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

final class HanzioBlurHostView: UIView {
  private let backdropContainer = UIView()
  private let blurView = HanzioBlurEffectView(effect: nil)
  private let fallbackView = UIView()
  private let overlayView = UIView()
  let contentContainer = UIView()
  private var reduceTransparencyObserver: NSObjectProtocol?

  var blurType: String = "xlight" {
    didSet { updateBlur() }
  }

  var blurAmount: Double = 10.0 {
    didSet { updateBlur() }
  }

  var colorScheme: String = "system" {
    didSet { updateBlur() }
  }

  var reducedTransparencyFallbackColor: UIColor = .white {
    didSet { updateBlur() }
  }

  var overlayColor: UIColor? {
    didSet {
      overlayView.backgroundColor = overlayColor ?? .clear
      overlayView.isHidden = overlayColor == nil
    }
  }

  var ignoreSafeArea: Bool = true {
    didSet { setNeedsLayout() }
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

    blurView.isUserInteractionEnabled = false
    backdropContainer.addSubview(blurView)

    fallbackView.isUserInteractionEnabled = false
    fallbackView.isHidden = true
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
      self?.updateBlur()
    }

    updateBlur()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let effectFrame = ignoreSafeArea ? bounds : bounds.inset(by: safeAreaInsets)
    backdropContainer.frame = effectFrame
    hanzioMirrorCorners(from: layer, to: backdropContainer.layer)
    let localBounds = backdropContainer.bounds
    blurView.frame = localBounds
    fallbackView.frame = localBounds
    overlayView.frame = localBounds
    contentContainer.frame = bounds
  }

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    setNeedsLayout()
  }

  private func updateBlur() {
    blurView.overrideUserInterfaceStyle = hanzioResolvedInterfaceStyle(
      for: blurType,
      colorScheme: colorScheme
    )

    if UIAccessibility.isReduceTransparencyEnabled {
      blurView.isHidden = true
      fallbackView.isHidden = blurAmount <= 0
      fallbackView.backgroundColor = reducedTransparencyFallbackColor
      return
    }

    fallbackView.isHidden = true
    blurView.isHidden = false
    blurView.updateBlur(
      style: hanzioBlurStyle(from: blurType),
      intensity: hanzioBlurIntensity(from: blurAmount)
    )
  }
}
