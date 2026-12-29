internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import UIKit
internal import UIKit.UIGestureRecognizerSubclass

final class HybridHanzioLiquidGlassView: HybridHanzioLiquidGlassViewSpec {
  typealias AllowedChildrenType = any View

  // Subclassing UIVisualEffectView directly lets UIKit's UIGlassContainerEffect merge sibling views.
  let view = HanzioLiquidGlassHostView(effect: nil)
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var glassType: String = "clear" {
    didSet { view.glassType = glassType }
  }

  var glassTintColor: Double? = nil {
    didSet { view.glassTintColor = glassTintColor.map { hanzioBlurColor(rgba: $0) } }
  }

  var glassOpacity: Double = 1.0 {
    didSet { view.glassOpacity = glassOpacity }
  }

  var isInteractive: Bool = true {
    didSet { view.setInteractive(isInteractive) }
  }

  var reducedTransparencyFallbackColor: Double = Double(0xFFFFFFFF) {
    didSet { view.reducedTransparencyFallbackColor = hanzioBlurColor(rgba: reducedTransparencyFallbackColor) }
  }

  var ignoreSafeArea: Bool = true {
    didSet { view.ignoreSafeArea = ignoreSafeArea }
  }

  var colorScheme: String = "system" {
    didSet { view.colorScheme = colorScheme }
  }

  var animated: Bool = true {
    didSet { view.animatesChanges = animated }
  }

  var animationDuration: Double? = nil {
    didSet { view.animationDuration = animationDuration }
  }

  var fallbackBlurType: String = "systemUltraThinMaterialLight" {
    didSet { view.fallbackBlurType = fallbackBlurType }
  }

  var fallbackBlurAmount: Double = 14.0 {
    didSet { view.fallbackBlurAmount = fallbackBlurAmount }
  }

  var materialTint: Double = 0.0
  var materialSaturation: Double = 1.0
  var materialRadius: Double = 22.0

  var accessibilityTitle: String = "" {
    didSet { view.accessibilityLabel = accessibilityTitle }
  }

  func setOnPress(listener: (any Callback<(), Void>)?) throws {
    view.onPress = listener
  }

  func appendChild(child: any HybridViewSpec) throws {
    view.contentView.addSubview(child.view)
    child.parentReference = self
  }

  func insertBefore(child: any HybridViewSpec, beforeChild: any HybridViewSpec) throws {
    if child === beforeChild { return }
    view.contentView.insertSubview(child.view, belowSubview: beforeChild.view)
    child.parentReference = self
  }

  func removeChild(child: any HybridViewSpec) throws {
    child.view.removeFromSuperview()
    child.parentReference = nil
  }
}

final class HanzioLiquidGlassHostView: UIVisualEffectView {
  private var fallbackBackdropContainer: UIView?
  private var fallbackBlurView: HanzioBlurEffectView?
  private var fallbackTintView: UIView?
  private var reduceTransparencyView: UIView?
  private var reduceTransparencyObserver: NSObjectProtocol?
  private lazy var pressRecognizer = PressGestureRecognizer(target: self, action: #selector(handlePress))

  /// While set, the glass is a button for touches and for VoiceOver.
  var onPress: (any Callback<(), Void>)? {
    didSet {
      isAccessibilityElement = onPress != nil
      if onPress == nil {
        removeGestureRecognizer(pressRecognizer)
      } else if pressRecognizer.view == nil {
        addGestureRecognizer(pressRecognizer)
      }
    }
  }

  var glassType: String = "clear" {
    didSet { updateEffect() }
  }

  var glassTintColor: UIColor? {
    didSet { updateEffect() }
  }

  var glassOpacity: Double = 1.0 {
    didSet { updateEffect() }
  }

  private var isInteractiveGlass: Bool = true

  var reducedTransparencyFallbackColor: UIColor = .white {
    didSet { updateEffect() }
  }

  var ignoreSafeArea: Bool = true {
    didSet { setNeedsLayout() }
  }

  var colorScheme: String = "system" {
    didSet {
      applyColorScheme()
      updateFallback()
    }
  }

  var animatesChanges: Bool = true
  var animationDuration: TimeInterval?

  var fallbackBlurType: String = "systemUltraThinMaterialLight" {
    didSet { updateFallback() }
  }

  var fallbackBlurAmount: Double = 14.0 {
    didSet { updateFallback() }
  }

  override init(effect: UIVisualEffect?) {
    super.init(effect: effect)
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
    reduceTransparencyObserver = NotificationCenter.default.addObserver(
      forName: UIAccessibility.reduceTransparencyStatusDidChangeNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      self?.updateEffect()
    }
    applyColorScheme()
    updateEffect()
  }

  @objc private func handlePress() {
    onPress?.callAndForget(())
  }

  override var accessibilityTraits: UIAccessibilityTraits {
    get {
      guard onPress != nil else { return super.accessibilityTraits }
      return isUserInteractionEnabled ? .button : [.button, .notEnabled]
    }
    set { super.accessibilityTraits = newValue }
  }

  override func accessibilityActivate() -> Bool {
    guard onPress != nil, isUserInteractionEnabled else { return super.accessibilityActivate() }
    handlePress()
    return true
  }

  func setInteractive(_ interactive: Bool) {
    guard interactive != isInteractiveGlass else { return }
    isInteractiveGlass = interactive
    if HanzioLiquidGlassSupport.isSupported && !UIAccessibility.isReduceTransparencyEnabled {
      // UIKit does not turn off isInteractive on an existing UIGlassEffect without clearing first.
      effect = nil
      effect = makeGlassEffect()
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let frame = ignoreSafeArea ? contentView.bounds : contentView.bounds.inset(by: safeAreaInsets)
    if let container = fallbackBackdropContainer {
      container.frame = frame
      hanzioMirrorCorners(from: layer, to: container.layer)
      let localBounds = container.bounds
      fallbackBlurView?.frame = localBounds
      fallbackTintView?.frame = localBounds
    }
    if let rtView = reduceTransparencyView {
      rtView.frame = frame
      hanzioMirrorCorners(from: layer, to: rtView.layer)
    }
  }

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    setNeedsLayout()
  }

  private func applyColorScheme() {
    switch colorScheme {
    case "light":
      overrideUserInterfaceStyle = .light
    case "dark":
      overrideUserInterfaceStyle = .dark
    default:
      overrideUserInterfaceStyle = .unspecified
    }
  }

  private func effectiveTintColor() -> UIColor? {
    guard let tint = glassTintColor else { return nil }
    let opacity = CGFloat(max(0.0, min(1.0, glassOpacity)))
    if opacity <= 0 { return nil }
    var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
    if tint.getRed(&r, green: &g, blue: &b, alpha: &a) {
      let scaledAlpha = a * opacity
      return scaledAlpha > 0 ? UIColor(red: r, green: g, blue: b, alpha: scaledAlpha) : nil
    }
    return tint.withAlphaComponent(opacity)
  }

  private func ensureReduceTransparencyView() -> UIView {
    if let existing = reduceTransparencyView {
      return existing
    }
    let view = UIView()
    view.isUserInteractionEnabled = false
    contentView.insertSubview(view, at: 0)
    reduceTransparencyView = view
    setNeedsLayout()
    return view
  }

  private func updateEffect() {
    if UIAccessibility.isReduceTransparencyEnabled {
      effect = nil
      hideFallbackViews()
      let rtView = ensureReduceTransparencyView()
      rtView.isHidden = glassType == "none"
      rtView.backgroundColor = reducedTransparencyFallbackColor
      return
    }

    reduceTransparencyView?.isHidden = true

    if HanzioLiquidGlassSupport.isSupported, #available(iOS 26.0, *) {
      hideFallbackViews()
      let nextEffect = makeGlassEffect()
      if animatesChanges, !UIAccessibility.isReduceMotionEnabled, window != nil {
        if let duration = animationDuration {
          UIView.animate(withDuration: duration) { self.effect = nextEffect }
        } else {
          UIView.animate { self.effect = nextEffect }
        }
      } else {
        effect = nextEffect
      }
      return
    }

    // Fallback on iOS < 26 (or UIDesignRequiresCompatibility): native blur + subtle tint layer.
    effect = nil
    updateFallback()
  }

  private func makeGlassEffect() -> UIVisualEffect? {
    guard #available(iOS 26.0, *) else { return nil }
    let style: UIGlassEffect.Style
    switch glassType {
    case "regular":
      style = .regular
    case "none":
      return nil
    default:
      style = .clear
    }
    let glass = UIGlassEffect(style: style)
    glass.isInteractive = isInteractiveGlass
    glass.tintColor = effectiveTintColor()
    return glass
  }

  private func ensureFallbackViews() -> (UIView, HanzioBlurEffectView, UIView) {
    if let container = fallbackBackdropContainer, let blur = fallbackBlurView, let tint = fallbackTintView {
      return (container, blur, tint)
    }
    let container = UIView()
    container.isUserInteractionEnabled = false
    container.clipsToBounds = true
    let blur = HanzioBlurEffectView(effect: nil)
    blur.isUserInteractionEnabled = false
    let tint = UIView()
    tint.isUserInteractionEnabled = false
    container.addSubview(blur)
    container.addSubview(tint)
    // Keep fallback backdrop pinned beneath React children in contentView.
    contentView.insertSubview(container, at: 0)
    fallbackBackdropContainer = container
    fallbackBlurView = blur
    fallbackTintView = tint
    setNeedsLayout()
    return (container, blur, tint)
  }

  private func hideFallbackViews() {
    fallbackBackdropContainer?.isHidden = true
  }

  private func updateFallback() {
    guard !HanzioLiquidGlassSupport.isSupported, !UIAccessibility.isReduceTransparencyEnabled else {
      return
    }
    if glassType == "none" {
      hideFallbackViews()
      return
    }
    let (container, blur, tint) = ensureFallbackViews()
    container.isHidden = false
    blur.overrideUserInterfaceStyle = hanzioResolvedInterfaceStyle(
      for: fallbackBlurType,
      colorScheme: colorScheme
    )
    blur.updateBlur(
      style: hanzioBlurStyle(from: fallbackBlurType),
      intensity: hanzioBlurIntensity(from: fallbackBlurAmount)
    )
    if let resolvedTint = effectiveTintColor() {
      tint.isHidden = false
      tint.backgroundColor = resolvedTint
    } else {
      tint.isHidden = true
      tint.backgroundColor = .clear
    }
  }
}

/// A press like `UIButton`'s: it counts when the finger lifts on the button, however long it was
/// held. A tap recognizer gives up on a long hold. A scroll that starts on the button cancels it.
private final class PressGestureRecognizer: UIGestureRecognizer {
  // How far outside the finger may drift, since glass stretches along with it.
  private static let slop: CGFloat = 40

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    if numberOfTouches > 1 { state = .failed }
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
    guard let view, let touch = touches.first else { return }
    let area = view.bounds.insetBy(dx: -Self.slop, dy: -Self.slop)
    state = area.contains(touch.location(in: view)) ? .recognized : .failed
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
    state = .cancelled
  }
}
