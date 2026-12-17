internal import Foundation
internal import QuartzCore
internal import UIKit

/// Converts an unsigned `0xRRGGBBAA` Double (from `colorToRgba` / `processColor`) to `UIColor`.
func hanzioBlurColor(rgba: Double) -> UIColor {
  guard rgba.isFinite else { return .clear }
  let clamped = max(0.0, min(Double(UInt32.max), rgba.rounded()))
  let value = UInt32(clamped)
  let r = CGFloat((value >> 24) & 0xFF) / 255.0
  let g = CGFloat((value >> 16) & 0xFF) / 255.0
  let b = CGFloat((value >> 8) & 0xFF) / 255.0
  let a = CGFloat(value & 0xFF) / 255.0
  return UIColor(red: r, green: g, blue: b, alpha: a)
}

func hanzioBlurStyle(from raw: String) -> UIBlurEffect.Style {
  switch raw {
  case "xlight": return .extraLight
  case "light": return .light
  case "dark": return .dark
  case "extraDark": return .systemThickMaterialDark
  case "regular": return .regular
  case "prominent": return .prominent
  case "systemUltraThinMaterial": return .systemUltraThinMaterial
  case "systemThinMaterial": return .systemThinMaterial
  case "systemMaterial": return .systemMaterial
  case "systemThickMaterial": return .systemThickMaterial
  case "systemChromeMaterial": return .systemChromeMaterial
  case "systemUltraThinMaterialLight": return .systemUltraThinMaterialLight
  case "systemThinMaterialLight": return .systemThinMaterialLight
  case "systemMaterialLight": return .systemMaterialLight
  case "systemThickMaterialLight": return .systemThickMaterialLight
  case "systemChromeMaterialLight": return .systemChromeMaterialLight
  case "systemUltraThinMaterialDark": return .systemUltraThinMaterialDark
  case "systemThinMaterialDark": return .systemThinMaterialDark
  case "systemMaterialDark": return .systemMaterialDark
  case "systemThickMaterialDark": return .systemThickMaterialDark
  case "systemChromeMaterialDark": return .systemChromeMaterialDark
  default: return .extraLight
  }
}

/// Returns a pinned interface style for non-adaptive blur presets, or `nil` for adaptive presets.
func hanzioBlurInterfaceStyle(for raw: String) -> UIUserInterfaceStyle? {
  switch raw {
  case "xlight", "light",
    "systemUltraThinMaterialLight", "systemThinMaterialLight",
    "systemMaterialLight", "systemThickMaterialLight", "systemChromeMaterialLight":
    return .light
  case "dark", "extraDark",
    "systemUltraThinMaterialDark", "systemThinMaterialDark",
    "systemMaterialDark", "systemThickMaterialDark", "systemChromeMaterialDark":
    return .dark
  default:
    return nil
  }
}

/// Resolves the effective `UIUserInterfaceStyle` for a blur preset plus an optional `'light' | 'dark' | 'system'` override.
func hanzioResolvedInterfaceStyle(for blurType: String, colorScheme: String) -> UIUserInterfaceStyle {
  if let pinned = hanzioBlurInterfaceStyle(for: blurType) {
    return pinned
  }
  switch colorScheme {
  case "light": return .light
  case "dark": return .dark
  default: return .unspecified
  }
}

/// Mirrors corner radius, masked corners, and corner curve from a host layer onto a clipped backdrop layer.
func hanzioMirrorCorners(from source: CALayer, to target: CALayer) {
  target.cornerRadius = source.cornerRadius
  target.maskedCorners = source.maskedCorners
  target.cornerCurve = source.cornerCurve
  target.masksToBounds = true
}

func hanzioBlurIntensity(from amount: Double) -> Double {
  guard amount.isFinite else { return 1.0 }
  return max(0.0, min(100.0, amount)) / 100.0
}

enum HanzioLiquidGlassSupport {
  static let isSupported: Bool = {
    guard #available(iOS 26.0, *) else {
      return false
    }
    if #available(iOS 27.0, *) {
      return true
    }
    let requiresCompatibility =
      Bundle.main.object(forInfoDictionaryKey: "UIDesignRequiresCompatibility") as? Bool ?? false
    return !requiresCompatibility
  }()
}

/// `UIVisualEffectView` with continuous blur intensity (`0.0...1.0`) via a paused
/// `UIViewPropertyAnimator`, healed across window moves, transitions, and foreground resumes.
/// Intentionally does not override `draw(_:)` so Core Animation never allocates an unused
/// pixel backing store for backdrop-effect layers.
final class HanzioBlurEffectView: UIVisualEffectView {
  private var animator: UIViewPropertyAnimator?
  private var blurStyle: UIBlurEffect.Style = .extraLight
  private var blurIntensity: Double = 0.1
  private var foregroundObserver: NSObjectProtocol?
  private var stabilizationDisplayLink: CADisplayLink?
  private var stabilizationFramesRemaining = 0

  override init(effect: UIVisualEffect?) {
    super.init(effect: effect)
    registerForegroundObserver()
  }

  required init?(coder: NSCoder) {
    super.init(coder: coder)
    registerForegroundObserver()
  }

  deinit {
    stopStabilization()
    animator?.stopAnimation(true)
    if let foregroundObserver {
      NotificationCenter.default.removeObserver(foregroundObserver)
    }
  }

  func updateBlur(style: UIBlurEffect.Style, intensity: Double) {
    let clamped = max(0.0, min(1.0, intensity))
    if style == blurStyle, let animator, animator.state == .active {
      blurIntensity = clamped
      animator.fractionComplete = CGFloat(clamped)
      return
    }
    blurStyle = style
    blurIntensity = clamped
    rebuildAnimator()
    startStabilizationIfNeeded()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil {
      rebuildAnimator()
      startStabilizationIfNeeded()
    } else {
      stopStabilization()
    }
  }

  private func registerForegroundObserver() {
    foregroundObserver = NotificationCenter.default.addObserver(
      forName: UIApplication.willEnterForegroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      self?.rebuildAnimator()
    }
  }

  private func rebuildAnimator() {
    animator?.stopAnimation(true)
    animator = nil
    effect = nil

    guard blurIntensity > 0 else { return }

    if blurIntensity >= 0.999 {
      effect = UIBlurEffect(style: blurStyle)
      return
    }

    let nextAnimator = UIViewPropertyAnimator(duration: 1.0, curve: .linear) { [weak self] in
      guard let self else { return }
      self.effect = UIBlurEffect(style: self.blurStyle)
    }
    nextAnimator.pausesOnCompletion = true
    nextAnimator.fractionComplete = CGFloat(blurIntensity)
    animator = nextAnimator
  }

  private func startStabilizationIfNeeded() {
    stopStabilization()
    guard window != nil, blurIntensity > 0, blurIntensity < 0.999 else { return }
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
    rebuildAnimator()
    stabilizationFramesRemaining -= 1
    if stabilizationFramesRemaining == 0 {
      stopStabilization()
    }
  }
}
