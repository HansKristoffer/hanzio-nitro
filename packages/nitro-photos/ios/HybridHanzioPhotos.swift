internal import Foundation
internal import NitroModules
internal import PhotosUI
internal import UIKit

final class HybridHanzioPhotos: HybridHanzioPhotosSpec {
  /// `nil` again once the picker is gone, because only the picker holds on to its delegate.
  private weak var activeDelegate: PhotoPickerDelegate?

  func isAvailable() throws -> Bool { true }

  func pickPhoto(
    quality: Double,
    maxDimension: Double,
    includeBase64: Bool
  ) throws -> any Promise<PickedPhoto?> {
    let clamped = min(1.0, max(0.05, quality))
    return .async {
      let top = await Self.topViewController()
      return try await withCheckedThrowingContinuation { continuation in
        DispatchQueue.main.async {
          guard self.activeDelegate?.isOpen != true else {
            continuation.resume(throwing: Self.error("A photo picker is already open"))
            return
          }
          guard let top else {
            continuation.resume(returning: nil)
            return
          }
          var config = PHPickerConfiguration()
          config.selectionLimit = 1
          config.filter = .images
          let picker = PHPickerViewController(configuration: config)
          let delegate = PhotoPickerDelegate(
            quality: CGFloat(clamped),
            maxDimension: CGFloat(maxDimension),
            includeBase64: includeBase64
          ) { result in
            continuation.resume(with: result)
          }
          self.activeDelegate = delegate
          picker.delegate = delegate
          picker.presentationController?.delegate = delegate
          objc_setAssociatedObject(picker, &PhotoPickerDelegate.key, delegate, .OBJC_ASSOCIATION_RETAIN)
          top.present(picker, animated: true)
        }
      }
    }
  }

  fileprivate static func error(_ message: String) -> NSError {
    NSError(domain: "HanzioPhotos", code: -1, userInfo: [NSLocalizedDescriptionKey: message])
  }

  /// The screen on top. One that is closing drops whatever opens on it, so this waits for it to go.
  @MainActor private static func topViewController() async -> UIViewController? {
    for _ in 0..<40 where currentTopViewController()?.isBeingDismissed == true {
      try? await Task.sleep(nanoseconds: 50_000_000)
    }
    return currentTopViewController()
  }

  private static func currentTopViewController() -> UIViewController? {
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
}

private final class PhotoPickerDelegate: NSObject, PHPickerViewControllerDelegate {
  static var key: UInt8 = 0

  private let quality: CGFloat
  private let maxDimension: CGFloat
  private let includeBase64: Bool
  /// Taken by the first event that ends the picker, because a promise can settle only once.
  private var completion: ((Result<PickedPhoto?, Error>) -> Void)?
  var isOpen: Bool { completion != nil }

  init(
    quality: CGFloat,
    maxDimension: CGFloat,
    includeBase64: Bool,
    completion: @escaping (Result<PickedPhoto?, Error>) -> Void
  ) {
    self.quality = quality
    self.maxDimension = maxDimension
    self.includeBase64 = includeBase64
    self.completion = completion
  }

  deinit {
    // The picker never opened, or the screen under it was closed.
    completion?(.success(nil))
  }

  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    picker.dismiss(animated: true)
    guard let completion = takeCompletion() else { return }
    guard let provider = results.first?.itemProvider else {
      completion(.success(nil))
      return
    }
    provider.loadObject(ofClass: UIImage.self) { object, error in
      completion(Result {
        guard let original = object as? UIImage else {
          throw error ?? HybridHanzioPhotos.error("Could not load the photo")
        }
        let image = self.scaledDown(original)
        guard let jpeg = image.jpegData(compressionQuality: self.quality) else {
          throw HybridHanzioPhotos.error("Could not convert the photo to JPEG")
        }
        let tempUrl = FileManager.default.temporaryDirectory
          .appendingPathComponent("\(UUID().uuidString).jpg")
        try jpeg.write(to: tempUrl)
        return PickedPhoto(
          uri: tempUrl.absoluteString,
          base64: self.includeBase64 ? jpeg.base64EncodedString() : "",
          width: Double(image.size.width * image.scale),
          height: Double(image.size.height * image.scale),
          mimeType: "image/jpeg"
        )
      })
    }
  }

  fileprivate func takeCompletion() -> ((Result<PickedPhoto?, Error>) -> Void)? {
    defer { completion = nil }
    return completion
  }

  private func scaledDown(_ image: UIImage) -> UIImage {
    let longestSide = max(image.size.width, image.size.height) * image.scale
    guard maxDimension > 0, longestSide > maxDimension else { return image }
    let ratio = maxDimension / longestSide * image.scale
    let size = CGSize(
      width: max(1, (image.size.width * ratio).rounded()),
      height: max(1, (image.size.height * ratio).rounded())
    )
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    return UIGraphicsImageRenderer(size: size, format: format).image { _ in
      image.draw(in: CGRect(origin: .zero, size: size))
    }
  }
}

extension PhotoPickerDelegate: UIAdaptivePresentationControllerDelegate {
  /// Swiping the picker down closes it without a call to `didFinishPicking`.
  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    takeCompletion()?(.success(nil))
  }
}
