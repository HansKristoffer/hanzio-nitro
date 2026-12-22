internal import Foundation
internal import HanzioOtaCore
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

/// Tells NitroUI which bundle to start, and rolls back one that doesn't get the app running.
@MainActor
private final class HanzioOtaBundleProvider: OTABundleProvider {
  private static var isInstalled = false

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
    }
  }

  func resolveBundle(embeddedFileURL: URL) -> OTABundleDescriptor? {
    HanzioOtaBoot.cancelWatchdog()
    let store = HanzioOtaBoot.store
    // iOS starts some apps ahead of time and may kill them at any point, which is not a crash.
    let isPrewarm = ProcessInfo.processInfo.environment["ActivePrewarm"] == "1"
    let selection = store.selectBundleForLaunch(detectsCrashes: !isPrewarm)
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
    store.triggerRollback(onlyIfUnconfirmed: false)
    return descriptor(for: store.selectBundleForLaunch())
  }

  func notifyForegroundLaunch(bundle: OTABundleDescriptor) {
    let store = HanzioOtaBoot.store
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
    if !message.contains("has already been destroyed") { HanzioOtaBoot.rollBackUnlessReady() }
  }

  /// `nil` starts the bundle inside the app.
  private func descriptor(for selection: HanzioOtaLaunchSelection) -> OTABundleDescriptor? {
    guard let fileURL = selection.bundleURL else { return nil }
    let sourceURL = URL(string: "app:///main.hbc") ?? fileURL
    return OTABundleDescriptor(fileURL: fileURL, sourceURL: sourceURL, isOTA: true)
  }
}
