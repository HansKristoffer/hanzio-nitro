internal import Foundation

/// The store of this process, and the watchdog that rolls back a new bundle which never gets the
/// app running. It knows nothing about NitroUI, so it can be shared by the bindings and the host.
public enum HanzioOtaBoot {
  private static let lock = NSLock()
  private static var _store: HanzioOtaStore?
  private static var reloader: (() -> Void)?
  private static var watchdogTimer: DispatchSourceTimer?
  private static var watchdogRemainingMs: Int = 0
  private static var watchdogStartedAt: Date?
  private static var recoveryStarted = false

  /// From this many early crashes in a row, the app waits for the fix before it starts again.
  private static let crashesBeforeWaiting = 3
  private static let recoveryWaitSeconds = 4.0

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

  public static let client = HanzioOtaUpdateClient(store: store)

  /// The host restarts NitroUI's runtime with this.
  public static func setReloader(_ handler: @escaping () -> Void) {
    lock.lock()
    reloader = handler
    lock.unlock()
  }

  public static func cancelWatchdog() {
    lock.lock()
    watchdogTimer?.cancel()
    watchdogTimer = nil
    watchdogRemainingMs = 0
    watchdogStartedAt = nil
    lock.unlock()
  }

  public static func requestReload() {
    cancelWatchdog()
    lock.lock()
    let handler = reloader
    lock.unlock()
    guard let handler else { return }
    DispatchQueue.main.async(execute: handler)
  }

  /// An app that crashes right after it starts may never get to its own update check, so this one
  /// runs next to it. If that isn't fast enough either, the app waits a moment for the fix.
  public static func recoverAfterCrash() {
    let store = store
    let crashes = store.crashesToRecoverFrom
    lock.lock()
    let isNeeded = crashes > 0 && !recoveryStarted
    if isNeeded { recoveryStarted = true }
    lock.unlock()
    guard isNeeded else { return }

    let done = DispatchSemaphore(value: 0)
    Task.detached(priority: .userInitiated) {
      // When this fails, the next launch tries again.
      try? await client.recover()
      done.signal()
    }
    if crashes >= crashesBeforeWaiting { _ = done.wait(timeout: .now() + recoveryWaitSeconds) }
  }

  /// Goes back to the version before this one, unless the app already called `markReady`.
  public static func rollBackUnlessReady(reason: String? = nil) {
    if store.triggerRollback(onlyIfUnconfirmed: true, reason: reason) { requestReload() }
  }

  public static func startWatchdog(milliseconds: Int) {
    let clamped = max(1_000, milliseconds)
    lock.lock()
    watchdogTimer?.cancel()
    watchdogTimer = nil
    watchdogRemainingMs = clamped
    watchdogStartedAt = Date()
    scheduleWatchdogLocked(milliseconds: clamped)
    lock.unlock()
  }

  public static func pauseWatchdog() {
    lock.lock()
    defer { lock.unlock() }
    guard let timer = watchdogTimer, let startedAt = watchdogStartedAt else { return }
    timer.cancel()
    watchdogTimer = nil
    let elapsedMs = Int(Date().timeIntervalSince(startedAt) * 1000.0)
    watchdogRemainingMs = max(250, watchdogRemainingMs - elapsedMs)
    watchdogStartedAt = nil
  }

  public static func resumeWatchdog() {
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

      rollBackUnlessReady(reason: "boot_watchdog_timeout")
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
