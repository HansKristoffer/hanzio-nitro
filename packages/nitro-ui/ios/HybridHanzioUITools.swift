internal import Foundation
internal import NitroModules
internal import UIKit

final class HybridHanzioUITools: HybridHanzioUIToolsSpec {
  func dismissKeyboard() throws {
    DispatchQueue.main.async {
      UIApplication.shared.sendAction(
        #selector(UIResponder.resignFirstResponder),
        to: nil,
        from: nil,
        for: nil
      )
    }
  }

  func warmRenderResources() throws {
    DispatchQueue.global(qos: .userInitiated).async {
      let paragraph = NSMutableParagraphStyle()
      paragraph.minimumLineHeight = 22
      paragraph.maximumLineHeight = 22
      let bounds = CGSize(width: 320, height: CGFloat.greatestFiniteMagnitude)
      for weight in [UIFont.Weight.regular, .medium, .semibold, .bold] {
        let text = NSAttributedString(
          string: "Ag",
          attributes: [
            .font: UIFont.systemFont(ofSize: 16, weight: weight),
            .paragraphStyle: paragraph,
          ]
        )
        _ = text.boundingRect(
          with: bounds,
          options: [.usesLineFragmentOrigin, .usesFontLeading],
          context: nil
        )
      }
      let config = UIImage.SymbolConfiguration(pointSize: 14, weight: .regular)
      guard let symbol = UIImage(systemName: "checkmark.circle", withConfiguration: config) else {
        return
      }
      let format = UIGraphicsImageRendererFormat()
      format.opaque = false
      _ = UIGraphicsImageRenderer(size: symbol.size, format: format).image { _ in
        symbol.withTintColor(.black, renderingMode: .alwaysOriginal).draw(at: .zero)
      }
    }
  }

  func preloadSymbols(symbols: [SymbolPreload]) throws {
    DispatchQueue.main.async {
      HybridHanzioSymbolIconView.preload(symbols)
    }
  }

  func isReduceMotionEnabled() throws -> Bool {
    hanzioIsReduceMotionEnabled()
  }

  func showToast(
    title: String,
    description: String,
    variant: String,
    durationMs: Double,
    actionTitle: String,
    id: String,
    placement: String,
    onAction: (any Callback<(), Void>)?,
    onDismiss: (any Callback<(), Void>)?
  ) throws {
    DispatchQueue.main.async {
      HanzioToastView.show(
        title: title,
        description: description,
        variant: variant,
        durationMs: durationMs,
        actionTitle: actionTitle,
        id: id,
        placement: placement,
        onAction: onAction,
        onDismiss: onDismiss
      )
    }
  }

  func hideToast() throws {
    DispatchQueue.main.async {
      HanzioToastView.hide()
    }
  }

  func presentImageViewer(
    urls: [String],
    selectedIndex: Double,
    title: String,
    onDismiss: (any Callback<(), Void>)?
  ) throws {
    guard !urls.isEmpty else { return }
    let idx = max(0, min(urls.count - 1, Int(selectedIndex)))
    DispatchQueue.main.async {
      guard let presenter = hanzioTopViewController() else { return }
      let viewer = HanzioImageViewerController(
        urls: urls,
        initialIndex: idx,
        viewerTitle: title,
        onDismiss: onDismiss
      )
      viewer.modalPresentationStyle = .overFullScreen
      viewer.modalTransitionStyle = .crossDissolve
      presenter.present(viewer, animated: true)
    }
  }
}

private final class HanzioImageViewerController: UIViewController, UIScrollViewDelegate {
  private let urls: [String]
  private var currentIndex: Int
  private let viewerTitle: String
  private let onDismiss: (any Callback<(), Void>)?

  private let scrollView = UIScrollView()
  private let imageView = UIImageView()
  private let titleLabel = UILabel()
  private let closeButton = UIButton(type: .close)
  private let spinner = UIActivityIndicatorView(style: .large)

  init(
    urls: [String],
    initialIndex: Int,
    viewerTitle: String,
    onDismiss: (any Callback<(), Void>)?
  ) {
    self.urls = urls
    self.currentIndex = initialIndex
    self.viewerTitle = viewerTitle
    self.onDismiss = onDismiss
    super.init(nibName: nil, bundle: nil)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .black

    scrollView.frame = view.bounds
    scrollView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    scrollView.minimumZoomScale = 1.0
    scrollView.maximumZoomScale = 4.0
    scrollView.delegate = self
    view.addSubview(scrollView)

    imageView.frame = scrollView.bounds
    imageView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    imageView.contentMode = .scaleAspectFit
    scrollView.addSubview(imageView)

    spinner.color = .white
    spinner.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(spinner)

    titleLabel.textColor = .white
    titleLabel.font = .preferredFont(forTextStyle: .headline)
    titleLabel.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(titleLabel)

    closeButton.translatesAutoresizingMaskIntoConstraints = false
    closeButton.addAction(UIAction { [weak self] _ in self?.finish() }, for: .touchUpInside)
    view.addSubview(closeButton)

    NSLayoutConstraint.activate([
      spinner.centerXAnchor.constraint(equalTo: view.centerXAnchor),
      spinner.centerYAnchor.constraint(equalTo: view.centerYAnchor),
      closeButton.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 12),
      closeButton.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),
      titleLabel.centerYAnchor.constraint(equalTo: closeButton.centerYAnchor),
      titleLabel.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
    ])

    let doubleTap = UITapGestureRecognizer(target: self, action: #selector(handleDoubleTap(_:)))
    doubleTap.numberOfTapsRequired = 2
    scrollView.addGestureRecognizer(doubleTap)

    let swipeDown = UISwipeGestureRecognizer(target: self, action: #selector(handleSwipeDown))
    swipeDown.direction = .down
    view.addGestureRecognizer(swipeDown)

    if urls.count > 1 {
      let swipeLeft = UISwipeGestureRecognizer(target: self, action: #selector(handleNext))
      swipeLeft.direction = .left
      view.addGestureRecognizer(swipeLeft)

      let swipeRight = UISwipeGestureRecognizer(target: self, action: #selector(handlePrev))
      swipeRight.direction = .right
      view.addGestureRecognizer(swipeRight)
    }

    loadCurrentImage()
  }

  func viewForZooming(in scrollView: UIScrollView) -> UIView? {
    imageView
  }

  private func loadCurrentImage() {
    scrollView.setZoomScale(1.0, animated: false)
    titleLabel.text = urls.count > 1
      ? "\(viewerTitle.isEmpty ? "" : "\(viewerTitle) · ")\(currentIndex + 1)/\(urls.count)"
      : viewerTitle
    guard let url = URL(string: urls[currentIndex]) else { return }
    spinner.startAnimating()
    let targetIndex = currentIndex
    URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
      let img = data.flatMap { UIImage(data: $0) }
      DispatchQueue.main.async {
        guard let self, self.currentIndex == targetIndex else { return }
        self.spinner.stopAnimating()
        self.imageView.image = img
      }
    }.resume()
  }

  @objc private func handleDoubleTap(_ recognizer: UITapGestureRecognizer) {
    if scrollView.zoomScale > 1.01 {
      scrollView.setZoomScale(1.0, animated: true)
    } else {
      scrollView.setZoomScale(2.5, animated: true)
    }
  }

  @objc private func handleSwipeDown() {
    finish()
  }

  @objc private func handleNext() {
    guard currentIndex + 1 < urls.count else { return }
    currentIndex += 1
    loadCurrentImage()
  }

  @objc private func handlePrev() {
    guard currentIndex > 0 else { return }
    currentIndex -= 1
    loadCurrentImage()
  }

  private func finish() {
    dismiss(animated: true) { [onDismiss] in
      onDismiss?.callAndForget(())
    }
  }
}
