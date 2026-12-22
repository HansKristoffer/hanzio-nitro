internal import AVFoundation
internal import AVKit
internal import CoreMedia
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

/// Inline hardware-accelerated native video surface backed by `AVPlayerViewController`
/// with audio-session playback activation, automatic pause on unmount, PiP, and optional controls.
final class HybridHanzioVideoView: HybridHanzioVideoViewSpec {
  typealias AllowedChildrenType = Never

  let view = VideoPlayerHostView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var sourceUrl: String = "" {
    didSet {
      guard sourceUrl != view.currentUrl else { return }
      view.load(urlString: sourceUrl, paused: paused)
    }
  }

  var paused: Bool = true {
    didSet { view.setPaused(paused) }
  }

  var muted: Bool = false {
    didSet { view.isMuted = muted }
  }

  var loop: Bool = false {
    didSet { view.isLooping = loop }
  }

  var showsControls: Bool = false {
    didSet { view.showsControls = showsControls }
  }

  var onReady: (any Callback<(Double, Double, Double), Void>)? {
    didSet { view.onReady = onReady }
  }

  var onLoadError: (any Callback<(String), Void>)? {
    didSet { view.onLoadError = onLoadError }
  }

  var onEnded: (any Callback<(), Void>)? {
    didSet { view.onEnded = onEnded }
  }

  func play() throws {
    paused = false
    view.play()
  }

  func pause() throws {
    paused = true
    view.pause()
  }
}

final class VideoPlayerHostView: UIView {
  private let controller = AVPlayerViewController()
  private var player: AVPlayer?
  private var statusObservation: NSKeyValueObservation?
  private var endObserver: NSObjectProtocol?
  private var attachedToParent = false
  private(set) var currentUrl = ""
  private var wantsPaused = true

  var isMuted = false { didSet { player?.isMuted = isMuted } }
  var isLooping = false
  var showsControls = false { didSet { controller.showsPlaybackControls = showsControls } }
  var onReady: (any Callback<(Double, Double, Double), Void>)?
  var onLoadError: (any Callback<(String), Void>)?
  var onEnded: (any Callback<(), Void>)?

  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = .black
    clipsToBounds = true
    controller.showsPlaybackControls = false
    controller.allowsPictureInPicturePlayback = true
    controller.entersFullScreenWhenPlaybackBegins = false
    controller.exitsFullScreenWhenPlaybackEnds = true
    controller.videoGravity = .resizeAspectFill
    controller.view.backgroundColor = .black
    addSubview(controller.view)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  deinit {
    teardownPlayer()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    controller.view.frame = bounds
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil {
      attachControllerIfNeeded()
    } else {
      player?.pause()
      detachControllerIfNeeded()
    }
  }

  func load(urlString: String, paused: Bool) {
    currentUrl = urlString
    wantsPaused = paused
    teardownPlayer()
    guard !urlString.isEmpty, let url = URL(string: urlString) else { return }

    let item = AVPlayerItem(url: url)
    let nextPlayer = AVPlayer(playerItem: item)
    nextPlayer.isMuted = isMuted
    player = nextPlayer
    controller.player = nextPlayer

    statusObservation = item.observe(\.status, options: [.new]) { [weak self] observed, _ in
      guard let self else { return }
      DispatchQueue.main.async {
        switch observed.status {
        case .readyToPlay:
          let size = observed.presentationSize
          let duration = observed.duration.seconds
          let safeDuration = duration.isFinite && duration > 0 ? duration : 0
          self.onReady?.callAndForget((Double(size.width), Double(size.height), safeDuration))
          if !self.wantsPaused {
            self.play()
          }
        case .failed:
          self.onLoadError?.callAndForget(
            observed.error?.localizedDescription ?? "Video failed to load"
          )
        default:
          break
        }
      }
    }

    endObserver = NotificationCenter.default.addObserver(
      forName: .AVPlayerItemDidPlayToEndTime,
      object: item,
      queue: .main
    ) { [weak self] _ in
      guard let self else { return }
      if self.isLooping {
        self.player?.seek(to: .zero)
        self.player?.play()
      } else {
        self.onEnded?.callAndForget(())
      }
    }
  }

  func setPaused(_ paused: Bool) {
    wantsPaused = paused
    if paused {
      pause()
    } else {
      play()
    }
  }

  func play() {
    if !isMuted {
      try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
      try? AVAudioSession.sharedInstance().setActive(true)
    }
    player?.play()
  }

  func pause() {
    player?.pause()
  }

  private func teardownPlayer() {
    statusObservation?.invalidate()
    statusObservation = nil
    if let endObserver {
      NotificationCenter.default.removeObserver(endObserver)
      self.endObserver = nil
    }
    player?.pause()
    player = nil
    controller.player = nil
  }

  private func attachControllerIfNeeded() {
    guard !attachedToParent, let parent = findParentViewController() else { return }
    parent.addChild(controller)
    controller.didMove(toParent: parent)
    attachedToParent = true
  }

  private func detachControllerIfNeeded() {
    guard attachedToParent else { return }
    controller.willMove(toParent: nil)
    controller.removeFromParent()
    attachedToParent = false
  }

  private func findParentViewController() -> UIViewController? {
    var responder: UIResponder? = next
    while let current = responder {
      if let vc = current as? UIViewController { return vc }
      responder = current.next
    }
    return nil
  }
}

final class HybridHanzioVideoTools: HybridHanzioVideoToolsSpec {
  func generatePoster(url: String, maxEdge: Double) throws -> any Promise<ArrayBuffer> {
    return .async {
      guard let parsed = URL(string: url) else {
        throw NSError(
          domain: "HanzioVideo",
          code: 1,
          userInfo: [NSLocalizedDescriptionKey: "Invalid video URL"]
        )
      }
      let asset = AVURLAsset(url: parsed)
      let generator = AVAssetImageGenerator(asset: asset)
      generator.appliesPreferredTrackTransform = true
      if maxEdge > 0 {
        generator.maximumSize = CGSize(width: maxEdge, height: maxEdge)
      }
      let cgImage = try await generator.image(at: .zero).image
      let uiImage = UIImage(cgImage: cgImage)
      guard let jpeg = uiImage.jpegData(compressionQuality: 0.82) else {
        throw NSError(
          domain: "HanzioVideo",
          code: 2,
          userInfo: [NSLocalizedDescriptionKey: "Failed to encode video poster"]
        )
      }
      return try ArrayBuffer.copy(data: jpeg)
    }
  }
}
