internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

final class HybridHanzioBlurDrawer: HybridHanzioBlurDrawerSpec {
  typealias AllowedChildrenType = any View

  let view = BlurDrawerView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  func configure(options: BlurDrawerOptions) throws {
    view.configure(options)
  }

  func setOnStateChange(listener: (any Callback<(Bool, Double), Void>)?) throws {
    view.onStateChange = listener
  }

  func setOnTransitionEnd(listener: (any Callback<(Bool), Void>)?) throws {
    view.onTransitionEnd = listener
  }

  func setOnProgress(listener: (any Callback<(Double), Void>)?) throws {
    view.onProgress = listener
  }

  // The React wrapper always mounts three views, in content, panel, footer order.
  private var children: [UIView] = []

  func appendChild(child: any HybridViewSpec) throws {
    children.removeAll { $0 === child.view }
    children.append(child.view)
    child.parentReference = self
    syncSlots()
  }

  func insertBefore(child: any HybridViewSpec, beforeChild: any HybridViewSpec) throws {
    if child === beforeChild { return }
    children.removeAll { $0 === child.view }
    guard let index = children.firstIndex(where: { $0 === beforeChild.view }) else {
      throw RuntimeError("Drawer sibling is missing.")
    }
    children.insert(child.view, at: index)
    child.parentReference = self
    syncSlots()
  }

  func removeChild(child: any HybridViewSpec) throws {
    children.removeAll { $0 === child.view }
    child.view.removeFromSuperview()
    child.parentReference = nil
    syncSlots()
  }

  private func syncSlots() {
    let slots = view.slots
    for (child, host) in zip(children, slots) where child.superview !== host {
      host.addSubview(child)
    }
    for child in children.dropFirst(slots.count) {
      child.removeFromSuperview()
    }
  }
}
