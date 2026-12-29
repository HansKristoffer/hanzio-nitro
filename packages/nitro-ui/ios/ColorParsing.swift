internal import Foundation
internal import UIKit

/// Parses `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb(...)`, and `rgba(...)` CSS color strings.
func hanzioCssColor(_ raw: String) -> UIColor? {
  let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
  guard !trimmed.isEmpty else { return nil }

  if trimmed.hasPrefix("#") {
    let hex = String(trimmed.dropFirst())
    if hex.count == 3, let val = UInt64(hex, radix: 16) {
      let r = CGFloat((val >> 8) & 0xF) / 15.0
      let g = CGFloat((val >> 4) & 0xF) / 15.0
      let b = CGFloat(val & 0xF) / 15.0
      return UIColor(red: r, green: g, blue: b, alpha: 1.0)
    }
    if hex.count == 4, let val = UInt64(hex, radix: 16) {
      let r = CGFloat((val >> 12) & 0xF) / 15.0
      let g = CGFloat((val >> 8) & 0xF) / 15.0
      let b = CGFloat((val >> 4) & 0xF) / 15.0
      let a = CGFloat(val & 0xF) / 15.0
      return UIColor(red: r, green: g, blue: b, alpha: a)
    }
    if hex.count == 6, let val = UInt64(hex, radix: 16) {
      let r = CGFloat((val >> 16) & 0xFF) / 255.0
      let g = CGFloat((val >> 8) & 0xFF) / 255.0
      let b = CGFloat(val & 0xFF) / 255.0
      return UIColor(red: r, green: g, blue: b, alpha: 1.0)
    }
    if hex.count == 8, let val = UInt64(hex, radix: 16) {
      let r = CGFloat((val >> 24) & 0xFF) / 255.0
      let g = CGFloat((val >> 16) & 0xFF) / 255.0
      let b = CGFloat((val >> 8) & 0xFF) / 255.0
      let a = CGFloat(val & 0xFF) / 255.0
      return UIColor(red: r, green: g, blue: b, alpha: a)
    }
    return nil
  }

  let lower = trimmed.lowercased()
  if lower.hasPrefix("rgb(") || lower.hasPrefix("rgba("), lower.hasSuffix(")") {
    guard let open = lower.firstIndex(of: "(") else { return nil }
    let inner = lower[lower.index(after: open)..<lower.index(before: lower.endIndex)]
    let separators = CharacterSet(charactersIn: ", /")
    let parts = inner.components(separatedBy: separators).filter { !$0.isEmpty }
    guard parts.count >= 3,
          let r = Double(parts[0]),
          let g = Double(parts[1]),
          let b = Double(parts[2])
    else { return nil }
    let a: Double
    if parts.count >= 4 {
      let rawAlpha = parts[3]
      if rawAlpha.hasSuffix("%"), let pct = Double(rawAlpha.dropLast()) {
        a = pct / 100.0
      } else {
        a = Double(rawAlpha) ?? 1.0
      }
    } else {
      a = 1.0
    }
    return UIColor(red: CGFloat(r / 255.0), green: CGFloat(g / 255.0), blue: CGFloat(b / 255.0), alpha: CGFloat(a))
  }

  return nil
}

func hanzioIsReduceMotionEnabled() -> Bool {
  UIAccessibility.isReduceMotionEnabled
}

func hanzioTopViewController() -> UIViewController? {
  let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
  let root = scenes.first(where: { $0.activationState == .foregroundActive })?
    .windows.first(where: { $0.isKeyWindow })?.rootViewController
    ?? scenes.first?.windows.first?.rootViewController
  var current = root
  while let presented = current?.presentedViewController {
    current = presented
  }
  return current
}
