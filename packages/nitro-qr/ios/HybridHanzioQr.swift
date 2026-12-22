internal import AVFoundation
internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

final class HybridHanzioQrScannerView: HybridHanzioQrScannerViewSpec {
  typealias AllowedChildrenType = Never

  let view = QrScannerHostView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var active: Bool = false {
    didSet { view.active = active }
  }

  func setOnScan(listener: (any Callback<(String), Void>)?) throws {
    view.onScan = listener
  }
}

final class QrScannerHostView: UIView, AVCaptureMetadataOutputObjectsDelegate {
  var active = false { didSet { updateSession() } }
  var onScan: (any Callback<(String), Void>)?

  private let session = AVCaptureSession()
  private let queue = DispatchQueue(label: "com.hanzio.nitro.qr-scanner", qos: .userInitiated)
  private var configured = false
  private lazy var previewLayer: AVCaptureVideoPreviewLayer = {
    let layer = AVCaptureVideoPreviewLayer(session: session)
    layer.videoGravity = .resizeAspectFill
    return layer
  }()

  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = .black
    clipsToBounds = true
    layer.addSublayer(previewLayer)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    previewLayer.frame = bounds
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    updateSession()
  }

  private func updateSession() {
    let shouldRun = active && window != nil
      && AVCaptureDevice.authorizationStatus(for: .video) == .authorized
    queue.async { [weak self] in
      guard let self else { return }
      if shouldRun {
        if !self.configured { self.configure() }
        if self.configured, !self.session.isRunning { self.session.startRunning() }
      } else if self.session.isRunning {
        self.session.stopRunning()
      }
    }
  }

  private func configure() {
    guard let device = AVCaptureDevice.default(for: .video),
          let input = try? AVCaptureDeviceInput(device: device)
    else { return }
    session.beginConfiguration()
    defer { session.commitConfiguration() }
    guard session.canAddInput(input) else { return }
    session.addInput(input)
    let output = AVCaptureMetadataOutput()
    guard session.canAddOutput(output) else { return }
    session.addOutput(output)
    output.setMetadataObjectsDelegate(self, queue: .main)
    let preferred: [AVMetadataObject.ObjectType] = [.qr, .ean13, .code128]
    output.metadataObjectTypes = preferred.filter { output.availableMetadataObjectTypes.contains($0) }
    configured = true
  }

  func metadataOutput(
    _ output: AVCaptureMetadataOutput,
    didOutput metadataObjects: [AVMetadataObject],
    from connection: AVCaptureConnection
  ) {
    guard active,
          let code = metadataObjects.compactMap({ $0 as? AVMetadataMachineReadableCodeObject }).first,
          let value = code.stringValue
    else { return }
    onScan?.callAndForget(value)
  }
}

final class HybridHanzioQrTools: HybridHanzioQrToolsSpec {
  func isAvailable() throws -> Bool {
    AVCaptureDevice.default(for: .video) != nil
  }

  func getCameraPermissionStatus() throws -> String {
    switch AVCaptureDevice.authorizationStatus(for: .video) {
    case .authorized: return "granted"
    case .denied, .restricted: return "denied"
    default: return "undetermined"
    }
  }

  func requestCameraPermission() throws -> any Promise<Bool> {
    return .async {
      await AVCaptureDevice.requestAccess(for: .video)
    }
  }
}
