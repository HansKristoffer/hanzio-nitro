internal import Foundation
internal import HanzioOtaCore
internal import NitroUIRenderer
internal import NitroUIRuntime
internal import UIKit

// This is a target of its own because NitroUIRuntime and the generated Nitro bindings can't be
// imported into the same Swift module.

/// NitroUI calls this on the main thread before it picks a bundle, because package.json names it as
/// `nitroUI.ios.appInitializer`. It runs again for every reload.
@_cdecl("hanzioOtaInstallHost")
public func hanzioOtaInstallHost() {
  if Thread.isMainThread {
    MainActor.assumeIsolated { HanzioOtaBundleProvider.install() }
  } else {
    DispatchQueue.main.sync {
      MainActor.assumeIsolated { HanzioOtaBundleProvider.install() }
    }
  }
}

private final class HanzioOtaAssetProviderAdapter: OTAAssetProvider {
  private let index: HanzioOtaAssetIndex

  init(index: HanzioOtaAssetIndex) {
    self.index = index
  }

  func resolveImage(named name: String, displayScale: Int) -> OTABitmapAsset? {
    guard let asset = index.resolveImage(named: name, displayScale: displayScale) else {
      return nil
    }
    return OTABitmapAsset(fileURL: asset.fileURL, scale: asset.scale)
  }

  func hasImage(named name: String) -> Bool {
    index.hasImage(named: name)
  }

  func resolveFont(named name: String) -> URL? {
    index.resolveFont(named: name)
  }
}

/// Tells NitroUI which bundle to start, serves its OTA assets, and rolls back one that doesn't get the app running.
@MainActor
private final class HanzioOtaBundleProvider: OTABundleProvider {
  private static var isInstalled = false
  private static var reloadWhenVisible = false
  /// Whether this start of the runtime still has to open a session, which waits for a screen.
  private static var needsSession = false
  private static var endSession: DispatchWorkItem?

  /// After this long on screen, a crash no longer counts as one while starting.
  private static let sessionSettlesSeconds = 30.0

  static func install() {
    // Debug builds, and builds without a stamped hanzio-ota.json, always run their own bundle.
    guard !isInstalled, HanzioOtaBoot.store.config != nil else { return }
    isInstalled = true
    NitroUIAppDelegate.otaBundleProvider = HanzioOtaBundleProvider()
    HanzioOtaBoot.setReloader {
      MainActor.assumeIsolated {
        (UIApplication.shared.delegate as? NitroUIAppDelegate)?.reloadRuntime()
      }
    }
    let center = NotificationCenter.default
    center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
      HanzioOtaBoot.pauseWatchdog()
      HanzioOtaBoot.store.markLeftForeground()
    }
    center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { _ in
      HanzioOtaBoot.resumeWatchdog()
      MainActor.assumeIsolated { _ = reloadIfHeld() }
    }
    // Without a queue these run before NitroUI shows the first screen, so a crash there counts too.
    for name in [UIScene.willConnectNotification, UIScene.willEnterForegroundNotification] {
      center.addObserver(forName: name, object: nil, queue: nil) { notification in
        let isVisible = notification.name == UIScene.willEnterForegroundNotification
        guard Thread.isMainThread else { return }
        MainActor.assumeIsolated { openSessionIfNeeded(isVisible: isVisible) }
      }
    }
  }

  private static var isPrewarm: Bool {
    // iOS starts some apps ahead of time and may kill them at any point, which is not a crash.
    ProcessInfo.processInfo.environment["ActivePrewarm"] == "1"
  }

  private static func openSessionIfNeeded(isVisible: Bool = false) {
    guard needsSession, !isPrewarm, isVisible || UIApplication.shared.applicationState != .background else { return }
    needsSession = false
    // By the time JavaScript asks for updates, the answer is here.
    HanzioOtaBoot.client.checkEarly()
    HanzioOtaBoot.store.openSession()
  }

  private static func reloadIfHeld() -> Bool {
    guard reloadWhenVisible else { return false }
    reloadWhenVisible = false
    HanzioOtaBoot.requestReload()
    return true
  }

  func resolveBundle(embeddedFileURL: URL) -> OTABundleDescriptor? {
    HanzioOtaBoot.cancelWatchdog()
    let store = HanzioOtaBoot.store
    store.setEmbeddedBundle(embeddedFileURL)
    if !Self.isPrewarm { HanzioOtaBoot.recoverAfterCrash() }
    Self.needsSession = true
    Self.openSessionIfNeeded()
    let selection = store.selectBundleForLaunch(detectsCrashes: !Self.isPrewarm)
    updateAssetProvider(for: selection.activeSha256)
    DispatchQueue.main.async { Self.expectBackgroundLaunch() }
    return descriptor(for: selection)
  }

  /// A launch in the background shows nothing, so `notifyForegroundLaunch` never comes. It counts as
  /// a good one if the app is still alive two seconds after its JavaScript ran.
  private static func expectBackgroundLaunch() {
    // Keeps iOS from suspending the app in those two seconds and killing it later.
    let task = UIApplication.shared.beginBackgroundTask()
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
      HanzioOtaBoot.store.markEvaluationSucceeded()
      UIApplication.shared.endBackgroundTask(task)
    }
  }

  func handleLaunchFailure(bundle: OTABundleDescriptor, error: any Error) -> OTABundleDescriptor? {
    HanzioOtaBoot.cancelWatchdog()
    let store = HanzioOtaBoot.store
    store.triggerRollback(onlyIfUnconfirmed: false, reason: "launch_failure: \(error.localizedDescription)")
    let selection = store.selectBundleForLaunch()
    updateAssetProvider(for: selection.activeSha256)
    return descriptor(for: selection)
  }

  func willBootEmbedded() {
    updateAssetProvider(for: nil)
  }

  func notifyForegroundLaunch(bundle: OTABundleDescriptor) {
    if Self.reloadIfHeld() { return }
    let store = HanzioOtaBoot.store
    Self.openSessionIfNeeded(isVisible: true)
    Self.endSession?.cancel()
    let endSession = DispatchWorkItem { HanzioOtaBoot.store.endSession() }
    Self.endSession = endSession
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.sessionSettlesSeconds, execute: endSession)
    // When an app starts, it gets active after its first render, so that didn't take it down either.
    store.markEvaluationSucceeded()
    if bundle.isOTA && store.recordForegroundMount() {
      HanzioOtaBoot.startWatchdog(milliseconds: store.config?.bootWatchdogMs ?? 10_000)
    }
  }

  /// An error nobody caught, for example in the first render. React shows nothing after that.
  func reportUncaughtError(source: String, message: String) {
    // Nitro's words for a callback from JavaScript that is gone, so from the version before a reload.
    // A window that was still closing is enough for that.
    if message.contains("has already been destroyed") { return }
    if UIApplication.shared.applicationState == .background, HanzioOtaBoot.store.holdForReload() {
      HanzioOtaBoot.cancelWatchdog()
      Self.reloadWhenVisible = true
      return
    }
    HanzioOtaBoot.rollBackUnlessReady(reason: "uncaught_error(\(source)): \(message)")
  }

  private func updateAssetProvider(for activeSha256: String?) {
    if let sha = activeSha256, let index = HanzioOtaBoot.store.assetIndex(forBundleSha256: sha) {
      OTAAssetRegistry.provider = HanzioOtaAssetProviderAdapter(index: index)
    } else {
      OTAAssetRegistry.provider = nil
    }
    OTAAssetRegistry.clearCaches()
  }

  /// `nil` starts the bundle inside the app.
  private func descriptor(for selection: HanzioOtaLaunchSelection) -> OTABundleDescriptor? {
    guard let fileURL = selection.bundleURL else { return nil }
    let sourceURL = URL(string: "app:///main.hbc") ?? fileURL
    return OTABundleDescriptor(fileURL: fileURL, sourceURL: sourceURL, isOTA: true)
  }
}
