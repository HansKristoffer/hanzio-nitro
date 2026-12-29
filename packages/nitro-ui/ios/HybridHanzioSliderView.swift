internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

final class HybridHanzioSliderView: HybridHanzioSliderViewSpec {
  typealias AllowedChildrenType = Never

  let view: ControlHostView<UISlider>
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private var onValueChange: (any Callback<(Double), Void>)?
  private var onSlidingComplete: (any Callback<(Double), Void>)?

  var value = 0.0 {
    didSet {
      let clamped = Float(clampedValue(value))
      if abs(view.control.value - clamped) > 0.0001 {
        view.control.setValue(clamped, animated: false)
      }
    }
  }

  var minimumValue = 0.0 {
    didSet {
      view.control.minimumValue = Float(minimumValue)
      view.control.value = Float(clampedValue(value))
    }
  }

  var maximumValue = 1.0 {
    didSet {
      view.control.maximumValue = Float(maximumValue)
      view.control.value = Float(clampedValue(value))
    }
  }

  var step = 0.0

  var disabled = false {
    didSet {
      view.control.isEnabled = !disabled
      view.control.alpha = disabled ? 0.5 : 1.0
    }
  }

  var minimumTrackTintColor = "" {
    didSet { view.control.minimumTrackTintColor = hanzioCssColor(minimumTrackTintColor) }
  }

  var maximumTrackTintColor = "" {
    didSet { view.control.maximumTrackTintColor = hanzioCssColor(maximumTrackTintColor) }
  }

  var thumbTintColor = "" {
    didSet { view.control.thumbTintColor = hanzioCssColor(thumbTintColor) }
  }

  var accessibilityTitle = "" {
    didSet { view.control.accessibilityLabel = accessibilityTitle.isEmpty ? nil : accessibilityTitle }
  }

  override init() throws {
    let host = ControlHostView(UISlider())
    host.fills = true
    self.view = host
    try super.init()
    host.control.minimumValue = 0
    host.control.maximumValue = 1
    host.control.addAction(
      UIAction { [weak self] _ in
        guard let self else { return }
        let snapped = self.snappedValue(Double(self.view.control.value))
        if abs(Double(self.view.control.value) - snapped) > 0.0001 {
          self.view.control.value = Float(snapped)
        }
        if abs(self.value - snapped) > 0.0001 {
          self.value = snapped
          self.onValueChange?.callAndForget(snapped)
        }
      },
      for: .valueChanged
    )
    let finish = UIAction { [weak self] _ in
      guard let self else { return }
      let snapped = self.snappedValue(Double(self.view.control.value))
      self.value = snapped
      self.onSlidingComplete?.callAndForget(snapped)
    }
    host.control.addAction(finish, for: .touchUpInside)
    host.control.addAction(finish, for: .touchUpOutside)
    host.control.addAction(finish, for: .touchCancel)
  }

  private func clampedValue(_ raw: Double) -> Double {
    let low = min(minimumValue, maximumValue)
    let high = max(minimumValue, maximumValue)
    return min(high, max(low, raw))
  }

  private func snappedValue(_ raw: Double) -> Double {
    let clamped = clampedValue(raw)
    guard step > 0, step.isFinite else { return clamped }
    let steps = ((clamped - minimumValue) / step).rounded()
    return clampedValue(minimumValue + steps * step)
  }

  func setOnValueChange(listener: (any Callback<(Double), Void>)?) throws {
    onValueChange = listener
  }

  func setOnSlidingComplete(listener: (any Callback<(Double), Void>)?) throws {
    onSlidingComplete = listener
  }
}
