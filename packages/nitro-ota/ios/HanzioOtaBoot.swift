public import Foundation
internal import UIKit

/// Process-wide OTA boot coordinator wired from the host app's `AppDelegate`.
public enum HanzioOtaBoot {
  private static let lock = NSLock()
  private static var _store: HanzioOtaStore?
  private static var reloader: (@MainActor () -> Void)?
  private static var watchdogTimer: DispatchSourceTimer?
  private static var watchdogRemainingMs: Int = 0
  private static var watchdogStartedAt: Date?
  private static var lifecycleObserversRegistered = false

  public static var store: HanzioOtaStore {
    lock.lock()
    defer { lock.unlock() }
    if let existing = _store {
      return existing
    }
    let config = loadStampedConfigFromBundle()
    let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
      ?? URL(fileURLWithPath: NSTemporaryDirectory(), isDirectory: true)
    let baseDir = appSupport.appendingPathComponent("HanzioOta", isDirectory: true)
    let created = HanzioOtaStore(baseDirectory: baseDir, config: config)
    _store = created
    return created
  }

  /// Register the host app's `NitroUIAppDelegate.reloadRuntime` closure.
  public static func registerReloader(_ handler: @escaping @MainActor () -> Void) {
    lock.lock()
    reloader = handler
    let shouldRegisterObservers = !lifecycleObserversRegistered
    lifecycleObserversRegistered = true
    lock.unlock()

    if shouldRegisterObservers {
      NotificationCenter.default.addObserver(
        forName: UIApplication.didEnterBackgroundNotification,
        object: nil,
        queue: .main
      ) { _ in
        pauseWatchdog()
      }
      NotificationCenter.default.addObserver(
        forName: UIApplication.willEnterForegroundNotification,
        object: nil,
        queue: .main
      ) { _ in
        resumeWatchdog()
      }
    }
  }

  /// Forwarded from `AppDelegate.releaseBundleURL()`.
  public static func releaseBundleURL() -> URL {
    let embedded = Bundle.main.bundleURL.appendingPathComponent("main.hbc")
    #if DEBUG
    return embedded
    #else
    let selection = store.selectBundleForLaunch()
    return selection.bundleURL ?? embedded
    #endif
  }

  /// Forwarded from `AppDelegate.didEvaluateReleaseBundle(at:)`.
  public static func didEvaluateReleaseBundle(at url: URL) {
    #if !DEBUG
    _ = url
    store.markEvaluationSucceeded()
    #endif
  }

  /// Forwarded from `AppDelegate.shouldRetryReleaseBundle(at:after:)`.
  public static func shouldRetryReleaseBundle(at url: URL, after error: Error) -> Bool {
    #if DEBUG
    return false
    #else
    _ = (url, error)
    cancelWatchdog()
    return store.triggerRollback(onlyIfUnconfirmed: false)
    #endif
  }

  /// Forwarded from `AppDelegate.willMountReleaseRootWindow()`.
  public static func willMountReleaseRootWindow() {
    #if !DEBUG
    let needsWatchdog = store.recordForegroundMount()
    if needsWatchdog {
      let ms = store.config?.bootWatchdogMs ?? 10_000
      startWatchdog(milliseconds: ms)
    }
    #endif
  }

  /// Forwarded from `AppDelegate.shouldRetryReleaseMount(after:)`.
  public static func shouldRetryReleaseMount(after error: Error) -> Bool {
    #if DEBUG
    return false
    #else
    _ = error
    cancelWatchdog()
    return store.triggerRollback(onlyIfUnconfirmed: false)
    #endif
  }

  internal static func cancelWatchdog() {
    lock.lock()
    watchdogTimer?.cancel()
    watchdogTimer = nil
    watchdogRemainingMs = 0
    watchdogStartedAt = nil
    lock.unlock()
  }

  internal static func requestReload() {
    cancelWatchdog()
    lock.lock()
    let handler = reloader
    lock.unlock()
    guard let handler else { return }
    DispatchQueue.main.async {
      MainActor.assumeIsolated {
        handler()
      }
    }
  }

  private static func startWatchdog(milliseconds: Int) {
    let clamped = max(1_000, milliseconds)
    lock.lock()
    watchdogTimer?.cancel()
    watchdogTimer = nil
    watchdogRemainingMs = clamped
    watchdogStartedAt = Date()
    scheduleWatchdogLocked(milliseconds: clamped)
    lock.unlock()
  }

  private static func pauseWatchdog() {
    lock.lock()
    defer { lock.unlock() }
    guard let timer = watchdogTimer, let startedAt = watchdogStartedAt else { return }
    timer.cancel()
    watchdogTimer = nil
    let elapsedMs = Int(Date().timeIntervalSince(startedAt) * 1000.0)
    watchdogRemainingMs = max(250, watchdogRemainingMs - elapsedMs)
    watchdogStartedAt = nil
  }

  private static func resumeWatchdog() {
    lock.lock()
    defer { lock.unlock() }
    guard watchdogTimer == nil, watchdogRemainingMs > 0 else { return }
    watchdogStartedAt = Date()
    scheduleWatchdogLocked(milliseconds: watchdogRemainingMs)
  }

  private static func scheduleWatchdogLocked(milliseconds: Int) {
    let timer = DispatchSource.makeTimerSource(queue: .main)
    timer.schedule(deadline: .now() + .milliseconds(milliseconds))
    timer.setEventHandler {
      lock.lock()
      watchdogTimer?.cancel()
      watchdogTimer = nil
      watchdogRemainingMs = 0
      watchdogStartedAt = nil
      lock.unlock()

      if store.triggerRollback(onlyIfUnconfirmed: true) {
        requestReload()
      }
    }
    watchdogTimer = timer
    timer.resume()
  }

  private static func loadStampedConfigFromBundle() -> HanzioOtaStampedConfig? {
    #if DEBUG
    return nil
    #else
    guard
      let url = Bundle.main.url(forResource: "hanzio-ota", withExtension: "json"),
      let data = try? Data(contentsOf: url),
      let config = try? JSONDecoder().decode(HanzioOtaStampedConfig.self, from: data),
      config.schema == 1,
      config.major >= 1,
      !config.fingerprint.isEmpty,
      !config.publicKeys.isEmpty
    else {
      return nil
    }
    return config
    #endif
  }
}
