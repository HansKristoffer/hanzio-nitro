internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

/// Anchored native popover using `UIPopoverPresentationController` (with `.none` adaptive style so
/// iPhone renders a true floating popover with an arrow rather than a full-screen sheet).
final class HybridHanzioPopoverView: HybridHanzioPopoverViewSpec {
  typealias AllowedChildrenType = any View

  let view = UIView()
  let layoutNode = LayoutNode()
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []
  let viewController: any HybridViewControllerSpec
  private let container: PopoverContentController

  var parentReference: (any HybridViewSpec)? {
    didSet {
      if parentReference == nil {
        try? dismiss()
      } else if open {
        DispatchQueue.main.async { [weak self] in self?.presentIfNeeded() }
      }
    }
  }

  var open = false {
    didSet {
      guard open != oldValue else { return }
      if open {
        DispatchQueue.main.async { [weak self] in self?.presentIfNeeded() }
      } else {
        container.dismissAnimated()
      }
    }
  }

  var preferredEdge = "any" {
    didSet { container.preferredEdge = preferredEdge }
  }

  var popoverBackgroundColor = "" {
    didSet {
      container.backgroundColorCss = popoverBackgroundColor
      container.applyBackgroundColor()
    }
  }

  var contentWidth = 260.0 {
    didSet { container.updatePreferredSize(width: contentWidth, height: contentHeight) }
  }

  var contentHeight = 0.0 {
    didSet { container.updatePreferredSize(width: contentWidth, height: contentHeight) }
  }

  override init() throws {
    let content = try HybridViewController()
    viewController = content
    container = PopoverContentController(content: content.viewController)
    try super.init()
    view.backgroundColor = .clear
    view.isUserInteractionEnabled = false
  }

  func setOnDismiss(listener: (any Callback<(), Void>)?) throws {
    container.onDismiss = listener
  }

  func dismiss() throws {
    open = false
    container.dismissAnimated()
  }

  private func presentIfNeeded() {
    guard open, view.window != nil else { return }
    container.present(anchoredTo: view)
  }

  func appendChild(child: any HybridViewSpec) throws {
    viewController.viewController.view.addSubview(child.view)
    child.parentReference = self
  }

  func insertBefore(child: any HybridViewSpec, beforeChild: any HybridViewSpec) throws {
    if child === beforeChild { return }
    viewController.viewController.view.insertSubview(child.view, belowSubview: beforeChild.view)
    child.parentReference = self
  }

  func removeChild(child: any HybridViewSpec) throws {
    child.view.removeFromSuperview()
    child.parentReference = nil
  }
}

private final class PopoverContentController: UIViewController, UIPopoverPresentationControllerDelegate {
  private let content: UIViewController
  var preferredEdge = "any"
  var backgroundColorCss = ""
  var onDismiss: (any Callback<(), Void>)?
  private var notifiedDismiss = false

  init(content: UIViewController) {
    self.content = content
    super.init(nibName: nil, bundle: nil)
    preferredContentSize = CGSize(width: 260, height: 180)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    applyBackgroundColor()
    addChild(content)
    content.view.frame = view.bounds
    content.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(content.view)
    content.didMove(toParent: self)
  }

  func applyBackgroundColor() {
    guard isViewLoaded else { return }
    if let custom = hanzioCssColor(backgroundColorCss) {
      view.backgroundColor = custom
      popoverPresentationController?.backgroundColor = custom
      return
    }
    if #available(iOS 26.0, *) {
      view.backgroundColor = .clear
      popoverPresentationController?.backgroundColor = nil
    } else {
      view.backgroundColor = .systemBackground
      popoverPresentationController?.backgroundColor = .systemBackground
    }
  }

  func updatePreferredSize(width: Double, height: Double) {
    let w = width > 0 ? CGFloat(width) : 260
    let h = height > 0 ? CGFloat(height) : 180
    preferredContentSize = CGSize(width: w, height: h)
  }

  func present(anchoredTo anchor: UIView) {
    guard presentingViewController == nil else { return }
    guard let presenter = hanzioTopViewController() else { return }
    if let coordinator = presenter.transitionCoordinator {
      coordinator.animate(alongsideTransition: nil) { [weak self, weak anchor] _ in
        guard let self, let anchor else { return }
        DispatchQueue.main.async { self.present(anchoredTo: anchor) }
      }
      return
    }

    notifiedDismiss = false
    modalPresentationStyle = .popover
    if let popover = popoverPresentationController {
      popover.delegate = self
      popover.sourceView = anchor
      popover.sourceRect = anchor.bounds
      popover.permittedArrowDirections = arrowDirections()
      if let custom = hanzioCssColor(backgroundColorCss) {
        popover.backgroundColor = custom
      }
    }
    presenter.present(self, animated: !hanzioIsReduceMotionEnabled())
  }

  func dismissAnimated() {
    guard presentingViewController != nil else { return }
    dismiss(animated: !hanzioIsReduceMotionEnabled())
  }

  private func arrowDirections() -> UIPopoverArrowDirection {
    switch preferredEdge {
    case "top": return .down
    case "bottom": return .up
    case "left": return .right
    case "right": return .left
    default: return .any
    }
  }

  func adaptivePresentationStyle(
    for controller: UIPresentationController,
    traitCollection: UITraitCollection
  ) -> UIModalPresentationStyle {
    .none
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    guard !notifiedDismiss else { return }
    notifiedDismiss = true
    onDismiss?.callAndForget(())
  }
}
