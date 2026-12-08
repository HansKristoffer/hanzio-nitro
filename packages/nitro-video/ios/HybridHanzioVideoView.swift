internal import AVFoundation
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

/// Inline hardware-accelerated native video surface backed by `AVPlayerLayer`.
final class HybridHanzioVideoView: HybridHanzioVideoViewSpec {
  typealias AllowedChildrenType = Never

  let view = PlayerContainerView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private var player: AVPlayer?
  private var statusObservation: NSKeyValueObservation?
  private var endObserver: NSObjectProtocol?
  private var currentUrl = ""

  var sourceUrl: String = "" {
    didSet {
      guard sourceUrl != currentUrl else { return }
      currentUrl = sourceUrl
      loadSource()
    }
  }

  var paused: Bool = true {
    didSet { applyPlaybackState() }
  }

  var muted: Bool = false {
    didSet { player?.isMuted = muted }
  }

  var loop: Bool = false

  var onReady: (any Callback<(), Void>)?
  var onLoadError: (any Callback<(String), Void>)?
  var onEnded: (any Callback<(), Void>)?

  override init() throws {
    try super.init()
    view.backgroundColor = .black
    view.clipsToBounds = true
  }

  deinit {
    teardownPlayer()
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
    view.playerLayer.player = nil
  }

  private func loadSource() {
    teardownPlayer()
    guard !sourceUrl.isEmpty, let url = URL(string: sourceUrl) else { return }

    let item = AVPlayerItem(url: url)
    let nextPlayer = AVPlayer(playerItem: item)
    nextPlayer.isMuted = muted
    view.playerLayer.player = nextPlayer
    view.playerLayer.videoGravity = .resizeAspectFill
    self.player = nextPlayer

    statusObservation = item.observe(\.status, options: [.new]) { [weak self] observed, _ in
      guard let self else { return }
      DispatchQueue.main.async {
        switch observed.status {
        case .readyToPlay:
          self.onReady?.callAndForget(())
          self.applyPlaybackState()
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
      if self.loop {
        self.player?.seek(to: .zero)
        self.player?.play()
      } else {
        self.onEnded?.callAndForget(())
      }
    }
  }

  private func applyPlaybackState() {
    guard let player else { return }
    if paused {
      player.pause()
    } else {
      player.play()
    }
  }
}

final class PlayerContainerView: UIView {
  override class var layerClass: AnyClass { AVPlayerLayer.self }
  var playerLayer: AVPlayerLayer { layer as! AVPlayerLayer }
}
