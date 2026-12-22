internal import Foundation
internal import NitroModules
internal import PhotosUI
internal import UIKit

final class HybridHanzioPhotos: HybridHanzioPhotosSpec {
  private var activeDelegate: PhotoPickerDelegate?
  private weak var activePicker: PHPickerViewController?

  func pickPhoto(quality: Double) throws -> any Promise<PickedPhoto?> {
    let clamped = min(1.0, max(0.05, quality))
    return Promise.async {
      try await withCheckedThrowingContinuation { continuation in
        DispatchQueue.main.async {
          // A second picker would replace the delegate, and the first promise would never settle.
          guard self.activePicker?.presentingViewController == nil else {
            continuation.resume(throwing: Self.error("A photo picker is already open"))
            return
          }
          guard let top = Self.topViewController() else {
            continuation.resume(returning: nil)
            return
          }
          var config = PHPickerConfiguration()
          config.selectionLimit = 1
          config.filter = .images
          let picker = PHPickerViewController(configuration: config)
          let delegate = PhotoPickerDelegate(quality: CGFloat(clamped)) { result in
            continuation.resume(returning: result)
          }
          self.activeDelegate = delegate
          self.activePicker = picker
          picker.delegate = delegate
          top.present(picker, animated: true)
        }
      }
    }
  }

  private static func error(_ message: String) -> NSError {
    NSError(domain: "HanzioPhotos", code: -1, userInfo: [NSLocalizedDescriptionKey: message])
  }

  private static func topViewController() -> UIViewController? {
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
  private let quality: CGFloat
  private let completion: (PickedPhoto?) -> Void

  init(quality: CGFloat, completion: @escaping (PickedPhoto?) -> Void) {
    self.quality = quality
    self.completion = completion
  }

  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    picker.dismiss(animated: true)
    guard let provider = results.first?.itemProvider,
          provider.canLoadObject(ofClass: UIImage.self) else {
      completion(nil)
      return
    }
    provider.loadObject(ofClass: UIImage.self) { object, _ in
      guard let image = object as? UIImage,
            let jpeg = image.jpegData(compressionQuality: self.quality) else {
        self.completion(nil)
        return
      }
      let tempUrl = FileManager.default.temporaryDirectory
        .appendingPathComponent("\(UUID().uuidString).jpg")
      try? jpeg.write(to: tempUrl)
      self.completion(PickedPhoto(
        uri: tempUrl.absoluteString,
        base64: jpeg.base64EncodedString(),
        width: Double(image.size.width * image.scale),
        height: Double(image.size.height * image.scale),
        mimeType: "image/jpeg"
      ))
    }
  }
}
