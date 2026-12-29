internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

/// Presents its Nitro children inside a native `UISheetPresentationController` or full-screen modal.
/// Its placeholder `view` stays hidden in the presenting tree while children render inside `viewController`.
final class HybridHanzioModalScreen: HybridHanzioModalScreenSpec {
  typealias AllowedChildrenType = any View

  let view = UIView()
  let layoutNode = LayoutNode()
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []
  let viewController: any HybridViewControllerSpec
  private let container: ModalScreenController
  private var needsSheetUpdate = false

  var parentReference: (any HybridViewSpec)? {
    didSet {
      if parentReference == nil {
        try? dismiss()
      } else if oldValue == nil {
        container.wantsPresented = true
        DispatchQueue.main.async { [container] in container.presentWhenIdle() }
      }
    }
  }

  var presentation = "formSheet" {
    didSet { container.presentation = presentation }
  }

  var detents: [Double] = [] {
    didSet {
      guard detents != oldValue else { return }
      container.detentFractions = detents
      needsSheetUpdate = true
    }
  }

  var showGrabber = true {
    didSet {
      guard showGrabber != oldValue else { return }
      container.showGrabber = showGrabber
      needsSheetUpdate = true
    }
  }

  var sheetBackgroundColor = "" {
    didSet {
      guard sheetBackgroundColor != oldValue else { return }
      container.backgroundColorCss = sheetBackgroundColor
      container.applyBackgroundColor()
    }
  }

  override init() throws {
    let content = try HybridViewController()
    viewController = content
    container = ModalScreenController(content: content.viewController)
    try super.init()
    view.isHidden = true
    view.isUserInteractionEnabled = false
  }

  func setOnDismiss(listener: (any Callback<(), Void>)?) throws {
    container.onDismiss = listener
  }

  func dismiss() throws {
    container.dismissShowingSnapshot()
  }

  func afterUpdate() throws {
    guard needsSheetUpdate, container.presentingViewController != nil else { return }
    needsSheetUpdate = false
    container.sheetPresentationController?.animateChanges { [container] in container.updateSheet() }
  }

  func setFrame(frame: Frame) throws {
    // UIKit sizes the presented controller; placeholder view remains empty.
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

private final class ModalScreenController: UIViewController, UIAdaptivePresentationControllerDelegate {
  private let content: UIViewController
  var presentation = "formSheet"
  var detentFractions: [Double] = []
  var showGrabber = true
  var backgroundColorCss = ""
  var onDismiss: (any Callback<(), Void>)?
  var wantsPresented = false
  private var notifiedDismiss = false

  init(content: UIViewController) {
    self.content = content
    super.init(nibName: nil, bundle: nil)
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
      return
    }
    if presentation == "fullScreenModal" {
      view.backgroundColor = .systemBackground
      return
    }
    // On iOS 26+, leave sheet background clear so UIKit's native Liquid Glass sheet material shows through.
    if #available(iOS 26.0, *) {
      view.backgroundColor = .clear
    } else {
      view.backgroundColor = .systemBackground
    }
  }

  func presentWhenIdle() {
    guard wantsPresented, presentingViewController == nil else { return }
    guard let presenter = hanzioTopViewController() else { return }
    if let coordinator = presenter.transitionCoordinator {
      coordinator.animate(alongsideTransition: nil) { [weak self] _ in
        DispatchQueue.main.async { self?.presentWhenIdle() }
      }
      return
    }
    notifiedDismiss = false
    switch presentation {
    case "fullScreenModal": modalPresentationStyle = .fullScreen
    case "pageSheet": modalPresentationStyle = .pageSheet
    default: modalPresentationStyle = .formSheet
    }
    presentationController?.delegate = self
    updateSheet()
    presenter.present(self, animated: true)
  }

  func updateSheet() {
    guard let sheet = sheetPresentationController else { return }
    sheet.prefersGrabberVisible = showGrabber
    sheet.prefersEdgeAttachedInCompactHeight = true
    sheet.widthFollowsPreferredContentSizeWhenEdgeAttached = false
    if detentFractions.isEmpty {
      sheet.detents = [.large()]
    } else {
      sheet.detents = detentFractions.enumerated().map { idx, fraction in
        if fraction >= 0.99 { return .large() }
        if abs(fraction - 0.5) < 0.01 { return .medium() }
        let clamped = max(0.15, min(1.0, fraction))
        return .custom(identifier: .init("hanzio.detent.\(idx)")) { ctx in
          ctx.maximumDetentValue * CGFloat(clamped)
        }
      }
    }
  }

  func dismissShowingSnapshot() {
    wantsPresented = false
    guard presentingViewController != nil else { return }
    if let snapshot = view.snapshotView(afterScreenUpdates: false) {
      snapshot.frame = view.bounds
      snapshot.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      view.addSubview(snapshot)
    }
    dismiss(animated: true)
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    wantsPresented = false
    guard !notifiedDismiss else { return }
    notifiedDismiss = true
    onDismiss?.callAndForget(())
  }
}
