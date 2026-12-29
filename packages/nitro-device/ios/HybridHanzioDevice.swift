internal import CryptoKit
internal import Darwin
public import Foundation
internal import Network
internal import NitroModules
internal import SafariServices
internal import Security
internal import StoreKit
public import UIKit
internal import UserNotifications

/// Shared process-wide bridge so host `AppDelegate` and `SceneDelegate` can forward
/// incoming URLs, universal links, APNs device tokens, notification taps, and Quick Actions.
public enum HanzioDeviceEvents {
  private static let lock = NSLock()
  private static let apnsTokenDefaultsKey = "hanzio.nitro.apns.token"
  private static var initialUrl: String?
  private static var apnsToken: String?
  private static var pendingNotificationBody: String?
  private static var pendingShortcutHref: String?
  private static var urlListeners: [ObjectIdentifier: (String) -> Void] = [:]
  private static var notificationListeners: [ObjectIdentifier: (String) -> Void] = [:]
  private static var shortcutListeners: [ObjectIdentifier: (String) -> Void] = [:]

  /// The link goes to the listeners, or waits for `getInitialUrl` if JS is still starting, never both.
  public static func handleIncomingUrl(_ url: URL) {
    let value = url.absoluteString
    lock.lock()
    let callbacks = Array(urlListeners.values)
    if callbacks.isEmpty {
      initialUrl = value
    }
    lock.unlock()
    for callback in callbacks {
      callback(value)
    }
  }

  public static func consumeInitialUrl() -> String? {
    lock.lock()
    defer { lock.unlock() }
    // Versions up to 0.2.0 also saved the link on disk, which opened it again on the next launch.
    UserDefaults.standard.removeObject(forKey: "hanzio.nitro.initial.url")
    let value = initialUrl
    initialUrl = nil
    return value
  }

  public static func setDevicePushToken(_ tokenData: Data) {
    let hex = tokenData.map { String(format: "%02x", $0) }.joined()
    lock.lock()
    apnsToken = hex
    lock.unlock()
    UserDefaults.standard.set(hex, forKey: apnsTokenDefaultsKey)
  }

  public static func getDevicePushToken() -> String? {
    lock.lock()
    defer { lock.unlock() }
    return apnsToken ?? UserDefaults.standard.string(forKey: apnsTokenDefaultsKey)
  }

  public static func handleNotificationResponse(_ bodyJson: String) {
    lock.lock()
    let callbacks = Array(notificationListeners.values)
    if callbacks.isEmpty {
      pendingNotificationBody = bodyJson
    }
    lock.unlock()
    for callback in callbacks {
      callback(bodyJson)
    }
  }

  public static func handleShortcutItem(_ item: UIApplicationShortcutItem) {
    let href = (item.userInfo?["href"] as? String) ?? item.type
    handleShortcutHref(href)
  }

  public static func handleShortcutHref(_ href: String) {
    lock.lock()
    let callbacks = Array(shortcutListeners.values)
    if callbacks.isEmpty {
      pendingShortcutHref = href
    }
    lock.unlock()
    for callback in callbacks {
      callback(href)
    }
  }

  internal static func registerUrlListener(id: ObjectIdentifier, callback: ((String) -> Void)?) {
    lock.lock()
    defer { lock.unlock() }
    if let callback {
      urlListeners[id] = callback
    } else {
      urlListeners.removeValue(forKey: id)
    }
  }

  internal static func registerNotificationListener(
    id: ObjectIdentifier,
    callback: ((String) -> Void)?
  ) -> String? {
    lock.lock()
    defer { lock.unlock() }
    if let callback {
      notificationListeners[id] = callback
      let pending = pendingNotificationBody
      pendingNotificationBody = nil
      return pending
    }
    notificationListeners.removeValue(forKey: id)
    return nil
  }

  internal static func registerShortcutListener(
    id: ObjectIdentifier,
    callback: ((String) -> Void)?
  ) -> String? {
    lock.lock()
    defer { lock.unlock() }
    if let callback {
      shortcutListeners[id] = callback
      let pending = pendingShortcutHref
      pendingShortcutHref = nil
      return pending
    }
    shortcutListeners.removeValue(forKey: id)
    return nil
  }
}

final class HybridHanzioDevice: HybridHanzioDeviceSpec {
  private static let launchUptime = ProcessInfo.processInfo.systemUptime
  private static let processStartEpoch: TimeInterval? = {
    var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
    var info = kinfo_proc()
    var size = MemoryLayout<kinfo_proc>.stride
    let result = mib.withUnsafeMutableBufferPointer { buf in
      sysctl(buf.baseAddress, u_int(buf.count), &info, &size, nil, 0)
    }
    guard result == 0 else { return nil }
    let tv = info.kp_proc.p_starttime
    return TimeInterval(tv.tv_sec) + TimeInterval(tv.tv_usec) / 1_000_000.0
  }()

  private let keychainService: String =
    Bundle.main.bundleIdentifier ?? "com.hanzio.nitro"
  private var appStateCallback: (any Callback<(String), Void>)?
  private var incomingUrlCallback: (any Callback<(String), Void>)?
  private var notificationCallback: (any Callback<(String), Void>)?
  private var shortcutCallback: (any Callback<(String), Void>)?
  private var networkPathCallback: (any Callback<(NetworkPath), Void>)?
  private var lifecycleObservers: [NSObjectProtocol] = []

  private var pathMonitor: NWPathMonitor? = nil
  private let pathQueue = DispatchQueue(label: "com.hanzio.nitro.network-path", qos: .utility)
  private let pathLock = NSLock()
  private var latestNetworkPath = NetworkPath(status: "unknown", kind: "none")

  private lazy var selectionGenerator = UISelectionFeedbackGenerator()
  private lazy var notificationGenerator = UINotificationFeedbackGenerator()
  private lazy var lightImpactGenerator = UIImpactFeedbackGenerator(style: .light)
  private lazy var mediumImpactGenerator = UIImpactFeedbackGenerator(style: .medium)
  private lazy var heavyImpactGenerator = UIImpactFeedbackGenerator(style: .heavy)

  override init() throws {
    try super.init()
    installLifecycleObservers()
  }

  deinit {
    pathLock.lock()
    let monitor = pathMonitor
    pathMonitor = nil
    pathLock.unlock()
    monitor?.cancel()
    for observer in lifecycleObservers {
      NotificationCenter.default.removeObserver(observer)
    }
    let id = ObjectIdentifier(self)
    HanzioDeviceEvents.registerUrlListener(id: id, callback: nil)
    _ = HanzioDeviceEvents.registerNotificationListener(id: id, callback: nil)
    _ = HanzioDeviceEvents.registerShortcutListener(id: id, callback: nil)
  }

  private func installLifecycleObservers() {
    let center = NotificationCenter.default
    let activeObs = center.addObserver(
      forName: UIApplication.didBecomeActiveNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      self?.appStateCallback?.callAndForget("active")
    }
    let backgroundObs = center.addObserver(
      forName: UIApplication.didEnterBackgroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      self?.appStateCallback?.callAndForget("background")
    }
    lifecycleObservers = [activeObs, backgroundObs]
  }

  private func ensureNetworkMonitor() {
    pathLock.lock()
    if pathMonitor != nil {
      pathLock.unlock()
      return
    }
    let monitor = NWPathMonitor()
    pathMonitor = monitor
    pathLock.unlock()
    monitor.pathUpdateHandler = { [weak self] nwPath in
      guard let self else { return }
      let next = Self.mapNetworkPath(nwPath)
      self.pathLock.lock()
      self.latestNetworkPath = next
      self.pathLock.unlock()
      self.networkPathCallback?.callAndForget(next)
    }
    monitor.start(queue: pathQueue)
  }

  private static func mapNetworkPath(_ path: NWPath) -> NetworkPath {
    let status: String
    switch path.status {
    case .satisfied: status = "online"
    case .unsatisfied: status = "offline"
    default: status = "unknown"
    }
    let kind: String
    if path.usesInterfaceType(.wifi) {
      kind = "wifi"
    } else if path.usesInterfaceType(.cellular) {
      kind = "cellular"
    } else if path.usesInterfaceType(.wiredEthernet) {
      kind = "wired"
    } else if path.status == .satisfied {
      kind = "other"
    } else {
      kind = "none"
    }
    return NetworkPath(status: status, kind: kind)
  }

  // MARK: - Keychain Secure Storage

  /// Apps read their session on every request, and each Keychain read goes to another process.
  private static var secureItems: [String: String] = [:]
  private static let secureItemsLock = NSLock()

  private static func rememberSecureItem(_ value: String?, for key: String) {
    secureItemsLock.lock()
    defer { secureItemsLock.unlock() }
    secureItems[key] = value
  }

  func getSecureItem(key: String) throws -> String? {
    Self.secureItemsLock.lock()
    let known = Self.secureItems[key]
    Self.secureItemsLock.unlock()
    if let known { return known }
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: keychainService,
      kSecAttrAccount as String: key,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    guard status == errSecSuccess, let data = item as? Data else {
      // Not remembered: the Keychain also has nothing to give before the phone's first unlock.
      return nil
    }
    let value = String(data: data, encoding: .utf8)
    Self.rememberSecureItem(value, for: key)
    return value
  }

  /// Throws when the value could not be stored, and then keeps the old one.
  func setSecureItem(key: String, value: String) throws {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: keychainService,
      kSecAttrAccount as String: key,
    ]
    let attributes: [String: Any] = [
      kSecValueData as String: Data(value.utf8),
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    ]
    var status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
    if status == errSecItemNotFound {
      status = SecItemAdd(query.merging(attributes) { $1 } as CFDictionary, nil)
    }
    guard status == errSecSuccess else { throw Self.keychainError("write to", status) }
    Self.rememberSecureItem(value, for: key)
  }

  func deleteSecureItem(key: String) throws {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: keychainService,
      kSecAttrAccount as String: key,
    ]
    let status = SecItemDelete(query as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else {
      throw Self.keychainError("remove from", status)
    }
    Self.rememberSecureItem(nil, for: key)
  }

  private static func keychainError(_ action: String, _ status: OSStatus) -> NSError {
    let reason = SecCopyErrorMessageString(status, nil) as String? ?? "status \(status)"
    return NSError(
      domain: "HanzioDevice",
      code: Int(status),
      userInfo: [NSLocalizedDescriptionKey: "Could not \(action) the Keychain: \(reason)"]
    )
  }

  // MARK: - Crypto Primitives

  func randomBytes(length: Double) throws -> ArrayBuffer {
    let count = max(0, Int(length))
    var bytes = Data(count: count)
    if count > 0 {
      let status = bytes.withUnsafeMutableBytes { ptr -> Int32 in
        guard let base = ptr.baseAddress else { return errSecParam }
        return SecRandomCopyBytes(kSecRandomDefault, count, base)
      }
      guard status == errSecSuccess else {
        throw NSError(domain: "HanzioDevice", code: Int(status))
      }
    }
    return try ArrayBuffer.copy(data: bytes)
  }

  func digest(algorithm: String, data: ArrayBuffer) throws -> ArrayBuffer {
    let input = data.toData(copyIfNeeded: false)
    let output: Data
    switch algorithm.uppercased() {
    case "SHA-256", "SHA256":
      output = Data(SHA256.hash(data: input))
    case "SHA-384", "SHA384":
      output = Data(SHA384.hash(data: input))
    case "SHA-512", "SHA512":
      output = Data(SHA512.hash(data: input))
    default:
      throw NSError(
        domain: "HanzioDevice",
        code: -1,
        userInfo: [NSLocalizedDescriptionKey: "Unsupported digest algorithm: \(algorithm)"]
      )
    }
    return try ArrayBuffer.copy(data: output)
  }

  // MARK: - Haptics

  private func runOnMain(_ work: @escaping () -> Void) {
    if Thread.isMainThread {
      work()
    } else {
      DispatchQueue.main.async(execute: work)
    }
  }

  func impact(style: String) throws {
    runOnMain {
      let generator: UIImpactFeedbackGenerator
      switch style {
      case "light": generator = self.lightImpactGenerator
      case "heavy": generator = self.heavyImpactGenerator
      default: generator = self.mediumImpactGenerator
      }
      generator.impactOccurred()
      generator.prepare()
    }
  }

  func selection() throws {
    runOnMain {
      self.selectionGenerator.selectionChanged()
      self.selectionGenerator.prepare()
    }
  }

  func notification(kind: String) throws {
    let feedbackType: UINotificationFeedbackGenerator.FeedbackType
    switch kind {
    case "warning": feedbackType = .warning
    case "error": feedbackType = .error
    default: feedbackType = .success
    }
    runOnMain {
      self.notificationGenerator.notificationOccurred(feedbackType)
      self.notificationGenerator.prepare()
    }
  }

  // MARK: - Clipboard & URLs

  func copyToClipboard(text: String) throws {
    DispatchQueue.main.async {
      UIPasteboard.general.string = text
    }
  }

  func openExternalUrl(url: String) throws -> any Promise<Bool> {
    return .async {
      guard let parsed = URL(string: url) else { return false }
      return await MainActor.run {
        guard UIApplication.shared.canOpenURL(parsed) else { return false }
        UIApplication.shared.open(parsed, options: [:], completionHandler: nil)
        return true
      }
    }
  }

  func openInAppBrowser(
    url: String,
    barTintHex: String,
    controlTintHex: String
  ) throws -> any Promise<Void> {
    return .async {
      guard let parsed = URL(string: url) else { return }
      let top = await Self.topViewController()
      await MainActor.run {
        guard let top else {
          UIApplication.shared.open(parsed)
          return
        }
        let safari = SFSafariViewController(url: parsed)
        if let barColor = Self.parseHexColor(barTintHex) {
          safari.preferredBarTintColor = barColor
        }
        if let controlColor = Self.parseHexColor(controlTintHex) {
          safari.preferredControlTintColor = controlColor
        }
        top.present(safari, animated: true)
      }
    }
  }

  // MARK: - Native Dialogs, Share Sheet & Review

  func showAlert(
    title: String,
    message: String,
    buttons: [String],
    destructiveIndex: Double,
    cancelIndex: Double
  ) throws -> any Promise<Double> {
    let promise: any Promise<Double> = .pending()
    Task { @MainActor in
      guard let presenter = await Self.topViewController() else {
        promise.resolve(result: -1.0)
        return
      }
      let alert = UIAlertController(
        title: title,
        message: message.isEmpty ? nil : message,
        preferredStyle: .alert
      )
      let destructiveIdx = Int(destructiveIndex)
      let cancelIdx = Int(cancelIndex)
      if buttons.isEmpty {
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in
          promise.resolve(result: 0.0)
        })
      } else {
        for (idx, label) in buttons.enumerated() {
          let style: UIAlertAction.Style
          if idx == destructiveIdx {
            style = .destructive
          } else if idx == cancelIdx {
            style = .cancel
          } else {
            style = .default
          }
          alert.addAction(UIAlertAction(title: label, style: style) { _ in
            promise.resolve(result: Double(idx))
          })
        }
      }
      presenter.present(alert, animated: true)
    }
    return promise
  }

  func shareTextFile(
    filename: String,
    content: String,
    mimeType: String
  ) throws -> any Promise<Void> {
    _ = mimeType
    return .async {
      let url = FileManager.default.temporaryDirectory.appendingPathComponent(filename)
      try content.write(to: url, atomically: true, encoding: .utf8)
      let top = await Self.topViewController()
      await MainActor.run {
        guard let top else { return }
        let activity = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        // An iPad shows this as a popover and crashes without an anchor.
        if let popover = activity.popoverPresentationController {
          popover.sourceView = top.view
          popover.sourceRect = CGRect(x: top.view.bounds.midX, y: top.view.bounds.midY, width: 0, height: 0)
          popover.permittedArrowDirections = []
        }
        top.present(activity, animated: true)
      }
    }
  }

  func requestAppReview() throws -> any Promise<Void> {
    return .async {
      await MainActor.run {
        guard let scene = UIApplication.shared.connectedScenes
          .compactMap({ $0 as? UIWindowScene })
          .first(where: { $0.activationState == .foregroundActive }) else {
          return
        }
        SKStoreReviewController.requestReview(in: scene)
      }
    }
  }

  // MARK: - Push Notifications & Quick Actions

  func requestPushPermission() throws -> any Promise<String> {
    return .async {
      let granted = (try? await UNUserNotificationCenter.current().requestAuthorization(
        options: [.alert, .badge, .sound]
      )) ?? false
      if granted {
        await MainActor.run { UIApplication.shared.registerForRemoteNotifications() }
        return "granted"
      }
      return "denied"
    }
  }

  func getPushPermissionStatus() throws -> any Promise<String> {
    return .async {
      let settings = await UNUserNotificationCenter.current().notificationSettings()
      switch settings.authorizationStatus {
      case .authorized, .provisional, .ephemeral: return "granted"
      case .denied: return "denied"
      default: return "undetermined"
      }
    }
  }

  func getDevicePushToken() throws -> any Promise<String?> {
    return .async {
      HanzioDeviceEvents.getDevicePushToken()
    }
  }

  func getApsEnvironment() throws -> String {
    #if DEBUG
      return "sandbox"
    #else
      return "production"
    #endif
  }

  func setNotificationResponseListener(callback: (any Callback<(String), Void>)?) throws {
    notificationCallback = callback
    let id = ObjectIdentifier(self)
    if let callback {
      let pending = HanzioDeviceEvents.registerNotificationListener(id: id) { body in
        callback.callAndForget(body)
      }
      if let pending {
        callback.callAndForget(pending)
      }
    } else {
      _ = HanzioDeviceEvents.registerNotificationListener(id: id, callback: nil)
    }
  }

  func setAppShortcuts(items: [AppShortcutItem]) throws {
    DispatchQueue.main.async {
      UIApplication.shared.shortcutItems = items.map { item in
        let icon: UIApplicationShortcutIcon? = item.icon.isEmpty
          ? nil
          : UIApplicationShortcutIcon(systemImageName: item.icon)
        return UIApplicationShortcutItem(
          type: item.id,
          localizedTitle: item.title,
          localizedSubtitle: item.subtitle.isEmpty ? nil : item.subtitle,
          icon: icon,
          userInfo: ["href": item.href as NSSecureCoding]
        )
      }
    }
  }

  func setAppShortcutListener(callback: (any Callback<(String), Void>)?) throws {
    shortcutCallback = callback
    let id = ObjectIdentifier(self)
    if let callback {
      let pending = HanzioDeviceEvents.registerShortcutListener(id: id) { href in
        callback.callAndForget(href)
      }
      if let pending {
        callback.callAndForget(pending)
      }
    } else {
      _ = HanzioDeviceEvents.registerShortcutListener(id: id, callback: nil)
    }
  }

  // MARK: - Network Reachability

  func getNetworkPath() throws -> NetworkPath {
    ensureNetworkMonitor()
    pathLock.lock()
    defer { pathLock.unlock() }
    return latestNetworkPath
  }

  func setNetworkPathListener(callback: (any Callback<(NetworkPath), Void>)?) throws {
    networkPathCallback = callback
    if callback != nil {
      ensureNetworkMonitor()
    }
  }

  // MARK: - App, Device & Diagnostics

  func getPlatform() throws -> String { "ios" }

  func getAppVersion() throws -> String {
    Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0.0.0"
  }

  func getBuildNumber() throws -> String {
    Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "1"
  }

  func isPhysicalDevice() throws -> Bool {
    #if targetEnvironment(simulator)
      return false
    #else
      return true
    #endif
  }

  func getSystemLocale() throws -> String {
    Locale.preferredLanguages.first ?? Locale.current.identifier
  }

  func getWindowMetrics() throws -> WindowMetrics {
    let bounds = UIScreen.main.bounds
    return WindowMetrics(
      width: Double(bounds.width),
      height: Double(bounds.height),
      scale: Double(UIScreen.main.scale)
    )
  }

  func getMemoryUsageBytes() throws -> Double {
    var info = task_vm_info_data_t()
    var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size) / 4
    let result = withUnsafeMutablePointer(to: &info) {
      $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
        task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
      }
    }
    return result == KERN_SUCCESS ? Double(info.phys_footprint) : 0.0
  }

  func getProcessUptimeMs() throws -> Double {
    if let start = Self.processStartEpoch {
      return max(0.0, (Date().timeIntervalSince1970 - start) * 1000.0)
    }
    return (ProcessInfo.processInfo.systemUptime - Self.launchUptime) * 1000.0
  }

  func getInitialUrl() throws -> String? {
    HanzioDeviceEvents.consumeInitialUrl()
  }

  func setStatusBarStyle(style: String) throws {
    _ = style
  }

  // MARK: - Lifecycle & Deep-Link Listeners

  func setAppStateListener(callback: (any Callback<(String), Void>)?) throws {
    appStateCallback = callback
  }

  func setIncomingUrlListener(callback: (any Callback<(String), Void>)?) throws {
    incomingUrlCallback = callback
    if let callback {
      HanzioDeviceEvents.registerUrlListener(id: ObjectIdentifier(self)) { url in
        callback.callAndForget(url)
      }
    } else {
      HanzioDeviceEvents.registerUrlListener(id: ObjectIdentifier(self), callback: nil)
    }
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

  private static func parseHexColor(_ raw: String) -> UIColor? {
    let cleaned = raw.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(
      in: CharacterSet(charactersIn: "#")
    )
    guard cleaned.count == 6, let value = UInt64(cleaned, radix: 16) else { return nil }
    let r = CGFloat((value >> 16) & 0xFF) / 255.0
    let g = CGFloat((value >> 8) & 0xFF) / 255.0
    let b = CGFloat(value & 0xFF) / 255.0
    return UIColor(red: r, green: g, blue: b, alpha: 1.0)
  }
}
