internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

final class HybridHanzioLiquidGlassContainer: HybridHanzioLiquidGlassContainerSpec {
  typealias AllowedChildrenType = any View

  let view = UIVisualEffectView(effect: nil)
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var spacing: Double = 0.0 {
    didSet { updateEffect() }
  }

  override init() throws {
    try super.init()
    updateEffect()
  }

  private func updateEffect() {
    guard HanzioLiquidGlassSupport.isSupported, #available(iOS 26.0, *) else {
      view.effect = nil
      return
    }
    let containerEffect = UIGlassContainerEffect()
    containerEffect.spacing = max(0.0, spacing)
    view.effect = containerEffect
  }

  // Sibling LiquidGlassView instances merge when mounted into the container's contentView.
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
