public import Foundation

public let hanzioOtaEmbeddedTarget = "__embedded__"

/// Launches in a row that a bundle which used to work may fail before it is rolled back.
private let maxFailedLaunches = 5

/// How long an update is skipped after a download that wasn't the file the signed track names.
private let rejectedDownloadMs: Int64 = 24 * 60 * 60 * 1000

/// How long an image or font that no update uses stays, so a broken download can go on where it was.
private let unusedAssetMs: Int64 = 24 * 60 * 60 * 1000

/// A download isn't the file that the signed track names.
public struct HanzioOtaIntegrityError: LocalizedError {
  public let errorDescription: String?

  init(_ message: String) {
    errorDescription = message
  }
}

/// How the last download of an update went.
public struct HanzioOtaInstallReport: Codable, Equatable, Sendable {
  public let sha256: String
  public let version: String
  /// "staged" or "failed".
  public let outcome: String
  /// "patch", "full", or "assets" when only images and fonts were missing.
  public let method: String
  public let afterCrash: Bool
  public let downloadedBytes: Int64
  public let durationMs: Int64
  public let finishedAtMs: Int64
  public let error: String?
}

public struct HanzioOtaStampedConfig: Codable, Equatable, Sendable {
  public let schema: Int
  public let app: String
  public let baseUrl: String
  public let channel: String
  public let platform: String
  public let major: Int
  public let fingerprint: String
  public let buildId: String
  public let allowDevMenu: Bool
  public let publicKeys: [String: String]
  public let previewPublicKeys: [String: String]?
  public let bootWatchdogMs: Int
  /// The release that is already in this build.
  public let includedRelease: String?
  /// Names of the images and fonts inside this build, which NitroUI uses before those of an update.
  public let embeddedAssets: Set<String>?

  public init(
    schema: Int = 1,
    app: String,
    baseUrl: String,
    channel: String,
    platform: String,
    major: Int,
    fingerprint: String,
    buildId: String,
    allowDevMenu: Bool,
    publicKeys: [String: String],
    previewPublicKeys: [String: String]? = nil,
    bootWatchdogMs: Int = 10_000,
    includedRelease: String? = nil,
    embeddedAssets: Set<String>? = nil
  ) {
    self.schema = schema
    self.app = app
    self.baseUrl = baseUrl
    self.channel = channel
    self.platform = platform
    self.major = major
    self.fingerprint = fingerprint
    self.buildId = buildId
    self.allowDevMenu = allowDevMenu
    self.publicKeys = publicKeys
    self.previewPublicKeys = previewPublicKeys
    self.bootWatchdogMs = bootWatchdogMs
    self.includedRelease = includedRelease
    self.embeddedAssets = embeddedAssets
  }
}

public struct HanzioOtaPersistedState: Codable, Equatable, Sendable {
  public var installId: String
  public var storedFingerprint: String
  public var storedBuildId: String
  public var activeSha256: String?
  public var activeVersion: String?
  public var lastKnownGoodSha256: String?
  public var lastKnownGoodVersion: String?
  public var stagedTargetSha256: String?
  public var stagedVersion: String?
  public var confirmed: Bool
  public var unconfirmedForegroundBoots: Int
  public var evaluatingInProgress: Bool
  /// Launches in a row of the active, confirmed bundle that ended before the app was running.
  public var failedLaunches: Int = 0
  public var blacklistedSha256s: [String]
  public var rolledBackSha256: String?
  public var rolledBackVersion: String?
  public var rolledBackReason: String?
  public var lastVerifiedPolicyRevision: Int
  public var lastVerifiedTrackRevision: Int
  public var cachedMinMajor: Int
  public var cachedStoreUrl: String?
  public var channelOverride: String?
  public var pinnedSha256: String?
  /// The app is starting, or has been on screen for less than half a minute.
  public var sessionOpen: Bool = false
  /// Processes in a row that died while `sessionOpen`.
  public var earlyCrashes: Int = 0
  /// When each update was rejected, in ms since 1970.
  public var rejectedDownloads: [String: Int64] = [:]
  public var lastInstall: HanzioOtaInstallReport?

  public static func initial(fingerprint: String, buildId: String) -> HanzioOtaPersistedState {
    HanzioOtaPersistedState(
      installId: UUID().uuidString.lowercased(),
      storedFingerprint: fingerprint,
      storedBuildId: buildId,
      activeSha256: nil,
      activeVersion: nil,
      lastKnownGoodSha256: nil,
      lastKnownGoodVersion: nil,
      stagedTargetSha256: nil,
      stagedVersion: nil,
      confirmed: true,
      unconfirmedForegroundBoots: 0,
      evaluatingInProgress: false,
      blacklistedSha256s: [],
      rolledBackSha256: nil,
      rolledBackVersion: nil,
      rolledBackReason: nil,
      lastVerifiedPolicyRevision: 0,
      lastVerifiedTrackRevision: 0,
      cachedMinMajor: 0,
      cachedStoreUrl: nil,
      channelOverride: nil,
      pinnedSha256: nil
    )
  }

  public init(
    installId: String,
    storedFingerprint: String,
    storedBuildId: String,
    activeSha256: String?,
    activeVersion: String?,
    lastKnownGoodSha256: String?,
    lastKnownGoodVersion: String?,
    stagedTargetSha256: String?,
    stagedVersion: String?,
    confirmed: Bool,
    unconfirmedForegroundBoots: Int,
    evaluatingInProgress: Bool,
    blacklistedSha256s: [String],
    rolledBackSha256: String?,
    rolledBackVersion: String?,
    rolledBackReason: String? = nil,
    lastVerifiedPolicyRevision: Int,
    lastVerifiedTrackRevision: Int,
    cachedMinMajor: Int,
    cachedStoreUrl: String?,
    channelOverride: String?,
    pinnedSha256: String?
  ) {
    self.installId = installId
    self.storedFingerprint = storedFingerprint
    self.storedBuildId = storedBuildId
    self.activeSha256 = activeSha256
    self.activeVersion = activeVersion
    self.lastKnownGoodSha256 = lastKnownGoodSha256
    self.lastKnownGoodVersion = lastKnownGoodVersion
    self.stagedTargetSha256 = stagedTargetSha256
    self.stagedVersion = stagedVersion
    self.confirmed = confirmed
    self.unconfirmedForegroundBoots = unconfirmedForegroundBoots
    self.evaluatingInProgress = evaluatingInProgress
    self.blacklistedSha256s = blacklistedSha256s
    self.rolledBackSha256 = rolledBackSha256
    self.rolledBackVersion = rolledBackVersion
    self.rolledBackReason = rolledBackReason
    self.lastVerifiedPolicyRevision = lastVerifiedPolicyRevision
    self.lastVerifiedTrackRevision = lastVerifiedTrackRevision
    self.cachedMinMajor = cachedMinMajor
    self.cachedStoreUrl = cachedStoreUrl
    self.channelOverride = channelOverride
    self.pinnedSha256 = pinnedSha256
  }

  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    self.installId = try c.decode(String.self, forKey: .installId)
    self.storedFingerprint = try c.decodeIfPresent(String.self, forKey: .storedFingerprint) ?? ""
    self.storedBuildId = try c.decodeIfPresent(String.self, forKey: .storedBuildId) ?? ""
    self.activeSha256 = try c.decodeIfPresent(String.self, forKey: .activeSha256)
    self.activeVersion = try c.decodeIfPresent(String.self, forKey: .activeVersion)
    self.lastKnownGoodSha256 = try c.decodeIfPresent(String.self, forKey: .lastKnownGoodSha256)
    self.lastKnownGoodVersion = try c.decodeIfPresent(String.self, forKey: .lastKnownGoodVersion)
    self.stagedTargetSha256 = try c.decodeIfPresent(String.self, forKey: .stagedTargetSha256)
    self.stagedVersion = try c.decodeIfPresent(String.self, forKey: .stagedVersion)
    self.confirmed = try c.decodeIfPresent(Bool.self, forKey: .confirmed) ?? true
    self.unconfirmedForegroundBoots = try c.decodeIfPresent(Int.self, forKey: .unconfirmedForegroundBoots) ?? 0
    self.evaluatingInProgress = try c.decodeIfPresent(Bool.self, forKey: .evaluatingInProgress) ?? false
    self.failedLaunches = try c.decodeIfPresent(Int.self, forKey: .failedLaunches) ?? 0
    self.blacklistedSha256s = try c.decodeIfPresent([String].self, forKey: .blacklistedSha256s) ?? []
    self.rolledBackSha256 = try c.decodeIfPresent(String.self, forKey: .rolledBackSha256)
    self.rolledBackVersion = try c.decodeIfPresent(String.self, forKey: .rolledBackVersion)
    self.rolledBackReason = try c.decodeIfPresent(String.self, forKey: .rolledBackReason)
    self.lastVerifiedPolicyRevision = try c.decodeIfPresent(Int.self, forKey: .lastVerifiedPolicyRevision) ?? 0
    self.lastVerifiedTrackRevision = try c.decodeIfPresent(Int.self, forKey: .lastVerifiedTrackRevision) ?? 0
    self.cachedMinMajor = try c.decodeIfPresent(Int.self, forKey: .cachedMinMajor) ?? 0
    self.cachedStoreUrl = try c.decodeIfPresent(String.self, forKey: .cachedStoreUrl)
    self.channelOverride = try c.decodeIfPresent(String.self, forKey: .channelOverride)
    self.pinnedSha256 = try c.decodeIfPresent(String.self, forKey: .pinnedSha256)
    self.sessionOpen = try c.decodeIfPresent(Bool.self, forKey: .sessionOpen) ?? false
    self.earlyCrashes = try c.decodeIfPresent(Int.self, forKey: .earlyCrashes) ?? 0
    self.rejectedDownloads = try c.decodeIfPresent([String: Int64].self, forKey: .rejectedDownloads) ?? [:]
    self.lastInstall = try c.decodeIfPresent(HanzioOtaInstallReport.self, forKey: .lastInstall)
  }
}

public struct HanzioOtaLaunchSelection: Equatable, Sendable {
  /// On-disk bundle URL to execute, or `nil` for the embedded store bundle.
  public let bundleURL: URL?
  public let launchStatus: String
  public let activeSha256: String?
}

public struct HanzioOtaVerifiedAssetRecord: Codable, Equatable, Sendable {
  public let kind: String
  public let name: String
  public let scale: Int?
  public let sha256: String
  public let size: Int
  public let url: String

  public init(kind: String, name: String, scale: Int? = nil, sha256: String, size: Int, url: String) {
    self.kind = kind
    self.name = name
    self.scale = scale
    self.sha256 = sha256
    self.size = size
    self.url = url
  }
}

public struct HanzioOtaStoredAssetEntry: Codable, Equatable, Sendable {
  public let kind: String
  public let name: String
  public let scale: Int?
  public let sha256: String

  public init(kind: String, name: String, scale: Int? = nil, sha256: String) {
    self.kind = kind
    self.name = name
    self.scale = scale
    self.sha256 = sha256
  }
}

public struct HanzioOtaResolvedImageAsset: Equatable, Sendable {
  public let fileURL: URL
  public let scale: Int

  public init(fileURL: URL, scale: Int) {
    self.fileURL = fileURL
    self.scale = scale
  }
}

/// Immutable, thread-safe lookup table for one OTA release's bitmap images and fonts on disk.
public final class HanzioOtaAssetIndex: Sendable {
  private let images: [String: [Int: URL]]
  private let fonts: [String: URL]

  public init(images: [String: [Int: URL]], fonts: [String: URL]) {
    self.images = images
    self.fonts = fonts
  }

  public var isEmpty: Bool {
    images.isEmpty && fonts.isEmpty
  }

  public func hasImage(named name: String) -> Bool {
    guard let scales = images[name] else { return false }
    return !scales.isEmpty
  }

  public func resolveImage(named name: String, displayScale: Int) -> HanzioOtaResolvedImageAsset? {
    guard let variants = images[name], !variants.isEmpty else { return nil }
    let order: [Int]
    switch displayScale {
    case 3...: order = [3, 2, 1]
    case 2: order = [2, 1, 3]
    default: order = [1, 2, 3]
    }
    for scale in order {
      if let url = variants[scale] {
        return HanzioOtaResolvedImageAsset(fileURL: url, scale: scale)
      }
    }
    if let first = variants.sorted(by: { $0.key < $1.key }).first {
      return HanzioOtaResolvedImageAsset(fileURL: first.value, scale: first.key)
    }
    return nil
  }

  public func resolveFont(named name: String) -> URL? {
    fonts[name]
  }
}

/// Turns the bundle `fromSha256` into the one of the release.
public struct HanzioOtaPatchRecord: Equatable, Sendable {
  public let fromSha256: String
  public let sha256: String
  public let size: Int
  public let url: String
  /// The patch itself, when the signed track already has it.
  public let data: Data?

  public init(fromSha256: String, sha256: String, size: Int, url: String, data: Data? = nil) {
    self.fromSha256 = fromSha256
    self.sha256 = sha256
    self.size = size
    self.url = url
    self.data = data
  }
}

public struct HanzioOtaVerifiedReleaseRecord: Equatable, Sendable {
  public let sha256: String
  public let version: String
  public let size: Int
  public let url: String
  public let assets: [HanzioOtaVerifiedAssetRecord]
  public let patches: [HanzioOtaPatchRecord]

  public init(
    sha256: String,
    version: String,
    size: Int,
    url: String,
    assets: [HanzioOtaVerifiedAssetRecord] = [],
    patches: [HanzioOtaPatchRecord] = []
  ) {
    self.sha256 = sha256
    self.version = version
    self.size = size
    self.url = url
    self.assets = assets
    self.patches = patches
  }
}

/// Platform-independent OTA state machine and atomic file store (`state.json` + `bundles/<sha256>.hbc`).
public final class HanzioOtaStore {
  public let baseDirectory: URL
  public let config: HanzioOtaStampedConfig?
  private let lock = NSLock()
  private let now: () -> Int64
  private let fileManager = FileManager.default
  private var state: HanzioOtaPersistedState
  private var stateLoadUnreadable = false
  private var launchStatus: String = "disabled"
  private var countedCurrentRuntimeLaunch = false
  /// The active bundle waits for a reload. Until then, reports come from the one before it.
  private var reloadPending = false
  private var pendingRollbackLaunch = false
  private var heldSha256: String?
  /// Updates that are downloading. Nothing on disk names their files yet, so cleaning up asks here.
  private var downloads: [HanzioOtaVerifiedReleaseRecord] = []
  private var verifiedReleasesBySha: [String: HanzioOtaVerifiedReleaseRecord] = [:]
  private var embeddedBundleURL: URL?

  public static func isValidChannel(_ channel: String) -> Bool {
    guard !channel.isEmpty, channel.count <= 64 else { return false }
    guard let first = channel.unicodeScalars.first,
          CharacterSet.alphanumerics.contains(first) else {
      return false
    }
    let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "._-"))
    return channel.unicodeScalars.allSatisfy { allowed.contains($0) }
  }

  public init(
    baseDirectory: URL,
    config: HanzioOtaStampedConfig?,
    now: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }
  ) {
    self.baseDirectory = baseDirectory
    self.config = config
    self.now = now
    self.state = HanzioOtaPersistedState.initial(
      fingerprint: config?.fingerprint ?? "",
      buildId: config?.buildId ?? ""
    )

    ensureNoBackupDirectory()

    guard let config else {
      self.launchStatus = "disabled"
      return
    }

    let stateURL = self.stateFileURL
    if fileManager.fileExists(atPath: stateURL.path) {
      let data: Data
      do {
        data = try Data(contentsOf: stateURL)
      } catch {
        // Pre-first-unlock or unreadable file: fail closed to embedded without overwriting state.
        self.stateLoadUnreadable = true
        self.launchStatus = "embedded"
        return
      }
      do {
        self.state = try JSONDecoder().decode(HanzioOtaPersistedState.self, from: data)
      } catch {
        // Corrupt or schema-incompatible JSON on a readable file: recover cleanly so the install heals.
        var recovered = HanzioOtaPersistedState.initial(
          fingerprint: config.fingerprint,
          buildId: config.buildId
        )
        if let raw = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let existingInstallId = raw["installId"] as? String,
           !existingInstallId.isEmpty {
          recovered.installId = existingInstallId
        }
        self.state = recovered
        persistLocked()
      }
    } else {
      persistLocked()
    }

    self.launchStatus = self.state.activeSha256 == nil ? "embedded" : "ok"
    if self.state.sessionOpen {
      self.state.sessionOpen = false
      self.state.earlyCrashes += 1
      persistLocked()
    }
    reconcileBinaryIdentityLocked(config: config)
  }

  /// The bundle inside the app, which patches can start from too.
  public func setEmbeddedBundle(_ url: URL) {
    lock.lock()
    defer { lock.unlock() }
    embeddedBundleURL = url
  }

  public var stateFileURL: URL {
    baseDirectory.appendingPathComponent("state.json")
  }

  public func bundlesDirectoryURL(for fingerprint: String) -> URL {
    baseDirectory.appendingPathComponent("bundles", isDirectory: true)
      .appendingPathComponent(fingerprint, isDirectory: true)
  }

  public func bundleFileURL(fingerprint: String, sha256: String) -> URL {
    bundlesDirectoryURL(for: fingerprint).appendingPathComponent("\(sha256).hbc")
  }

  public func bundleAssetsIndexURL(fingerprint: String, sha256: String) -> URL {
    bundlesDirectoryURL(for: fingerprint).appendingPathComponent("\(sha256).assets.json")
  }

  public var assetsDirectoryURL: URL {
    baseDirectory.appendingPathComponent("assets", isDirectory: true)
  }

  public func assetFileURL(sha256: String) -> URL {
    assetsDirectoryURL.appendingPathComponent(sha256)
  }

  public var effectiveChannel: String {
    lock.lock()
    defer { lock.unlock() }
    guard let config else { return "" }
    if config.allowDevMenu, let override = state.channelOverride, !override.isEmpty {
      return override
    }
    return config.channel
  }

  public func trustedKeysForChannel(_ channel: String) -> [String: String] {
    guard let config else { return [:] }
    if config.allowDevMenu && channel != config.channel, let previewKeys = config.previewPublicKeys {
      var merged = config.publicKeys
      for (k, v) in previewKeys { merged[k] = v }
      return merged
    }
    return config.publicKeys
  }

  public func trustedKeysForDevIndex() -> [String: String] {
    guard let config, config.allowDevMenu else { return [:] }
    var merged = config.publicKeys
    if let previewKeys = config.previewPublicKeys {
      for (k, v) in previewKeys { merged[k] = v }
    }
    return merged
  }

  public func currentSnapshot() -> (state: HanzioOtaPersistedState, launchStatus: String, disabled: Bool) {
    lock.lock()
    defer { lock.unlock() }
    return (state, launchStatus, config == nil)
  }

  /// How many processes in a row died soon after they started, when going back to an older update
  /// doesn't solve it. The update was fine before, or it is the store build itself, so only a newer
  /// update can help.
  public var crashesToRecoverFrom: Int {
    lock.lock()
    defer { lock.unlock() }
    guard config != nil, !stateLoadUnreadable, state.confirmed, state.stagedTargetSha256 == nil else { return 0 }
    return state.earlyCrashes
  }

  /// From here on, a process that dies before `endSession()` counts as an early crash.
  public func openSession() {
    lock.lock()
    defer { lock.unlock() }
    guard config != nil, !stateLoadUnreadable, !state.sessionOpen else { return }
    state.sessionOpen = true
    persistLocked()
  }

  /// The app runs for a while, or the user left it, so this process didn't crash early.
  public func endSession() {
    lock.lock()
    defer { lock.unlock() }
    endSessionLocked()
  }

  private func endSessionLocked() {
    guard config != nil, !stateLoadUnreadable, state.sessionOpen || state.earlyCrashes > 0 else { return }
    state.sessionOpen = false
    state.earlyCrashes = 0
    persistLocked()
  }

  /// The running version broke in the background, where nobody sees it and an app can't do everything.
  /// That says little about the update, so it may start again once the app is visible, but only once.
  public func holdForReload() -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard config != nil, !stateLoadUnreadable, !reloadPending else { return false }
    guard let active = state.activeSha256, !state.confirmed, active != heldSha256 else { return false }
    heldSha256 = active
    reloadPending = true
    state.evaluatingInProgress = false
    persistLocked()
    return true
  }

  /// Picks the bundle to start. With `detectsCrashes`, a process that dies before
  /// `markEvaluationSucceeded()` counts as a crash of that bundle on the next launch.
  public func selectBundleForLaunch(detectsCrashes: Bool = true) -> HanzioOtaLaunchSelection {
    lock.lock()
    defer { lock.unlock() }

    guard let config else {
      launchStatus = "disabled"
      return HanzioOtaLaunchSelection(bundleURL: nil, launchStatus: "disabled", activeSha256: nil)
    }
    if stateLoadUnreadable {
      launchStatus = "embedded"
      return HanzioOtaLaunchSelection(bundleURL: nil, launchStatus: "embedded", activeSha256: nil)
    }

    countedCurrentRuntimeLaunch = false
    reloadPending = false
    var rolledBackThisLaunch = pendingRollbackLaunch
    pendingRollbackLaunch = false

    // 1. Promote staged target on cold start.
    if let staged = state.stagedTargetSha256 {
      rolledBackThisLaunch = false
      state.rolledBackSha256 = nil
      state.rolledBackVersion = nil
      state.rolledBackReason = nil
      promoteStagedLocked(staged)
      persistLocked()
      if state.activeSha256 == nil {
        launchStatus = "embedded"
        return HanzioOtaLaunchSelection(bundleURL: nil, launchStatus: "embedded", activeSha256: nil)
      }
    }

    // 2. Check for a crash loop or an interrupted evaluation BEFORE evaluation.
    if let active = state.activeSha256 {
      if state.confirmed && state.evaluatingInProgress {
        state.failedLaunches += 1
      }
      let fileURL = bundleFileURL(fingerprint: config.fingerprint, sha256: active)
      let missingFile = !fileManager.fileExists(atPath: fileURL.path)
      let isBlacklisted = state.blacklistedSha256s.contains(active)
      let evalDied = !state.confirmed && state.evaluatingInProgress
      let exceededForegroundThreshold = !state.confirmed && state.unconfirmedForegroundBoots >= 2
      let keepsFailing = state.failedLaunches >= maxFailedLaunches

      if missingFile || isBlacklisted || evalDied || exceededForegroundThreshold || keepsFailing {
        let reason: String
        if missingFile { reason = "missing_bundle" }
        else if isBlacklisted { reason = "blacklisted" }
        else if evalDied { reason = "eval_crash" }
        else if exceededForegroundThreshold { reason = "unconfirmed_boot_limit" }
        else { reason = "crash_loop" }
        applyRollbackLocked(failedSha256: active, config: config, reason: reason)
        rolledBackThisLaunch = true
      }
    }

    // 3. Save that this bundle is starting. When that fails, for example on a phone without free space,
    // a crash would be forgotten and a broken update would start again every time.
    if state.activeSha256 != nil {
      state.evaluatingInProgress = detectsCrashes
      if !persistLocked() && !state.confirmed { activateLastKnownGoodLocked(config: config) }
    }

    // 4. Return active bundle URL or embedded nil.
    if let active = state.activeSha256 {
      let fileURL = bundleFileURL(fingerprint: config.fingerprint, sha256: active)
      if fileManager.fileExists(atPath: fileURL.path) {
        launchStatus = rolledBackThisLaunch ? "rolled_back" : "ok"
        return HanzioOtaLaunchSelection(bundleURL: fileURL, launchStatus: launchStatus, activeSha256: active)
      }
      // Fallback if file vanished unexpectedly.
      state.activeSha256 = nil
      state.activeVersion = nil
      state.evaluatingInProgress = false
      persistLocked()
    }

    launchStatus = rolledBackThisLaunch ? "rolled_back" : "embedded"
    return HanzioOtaLaunchSelection(bundleURL: nil, launchStatus: launchStatus, activeSha256: nil)
  }

  public func markEvaluationSucceeded() {
    lock.lock()
    defer { lock.unlock() }
    guard config != nil, !stateLoadUnreadable else { return }
    if state.evaluatingInProgress {
      state.evaluatingInProgress = false
      persistLocked()
    }
  }

  /// Counts a launch the user can see. Returns `true` when the watchdog has to guard a new bundle.
  @discardableResult
  public func recordForegroundMount() -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard config != nil, !stateLoadUnreadable, !reloadPending, state.activeSha256 != nil else { return false }
    if !countedCurrentRuntimeLaunch {
      countedCurrentRuntimeLaunch = true
      if state.confirmed {
        state.failedLaunches += 1
      } else {
        state.unconfirmedForegroundBoots += 1
      }
      persistLocked()
    }
    return !state.confirmed
  }

  /// The user left a running app, so this launch did not crash even if `markReady` never came.
  public func markLeftForeground() {
    lock.lock()
    defer { lock.unlock() }
    endSessionLocked()
    guard config != nil, !stateLoadUnreadable, state.failedLaunches > 0 else { return }
    state.failedLaunches = 0
    persistLocked()
  }

  /// Called on synchronous eval/mount throw, and for an unconfirmed bundle also on foreground watchdog expiry,
  /// an uncaught error or `reportBootError`.
  /// Returns `true` if a rollback occurred and the runtime should retry/reload into fallback.
  @discardableResult
  public func triggerRollback(onlyIfUnconfirmed: Bool, reason: String? = nil) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard let config, !stateLoadUnreadable else { return false }
    guard let active = state.activeSha256 else { return false }
    if onlyIfUnconfirmed && (state.confirmed || reloadPending) {
      return false
    }
    reloadPending = true
    pendingRollbackLaunch = true
    applyRollbackLocked(failedSha256: active, config: config, reason: reason)
    return true
  }

  public func markReady() {
    lock.lock()
    defer { lock.unlock() }
    guard let config, !stateLoadUnreadable else { return }
    if reloadPending {
      return
    }
    guard let active = state.activeSha256 else {
      return
    }
    state.confirmed = true
    state.lastKnownGoodSha256 = active
    state.lastKnownGoodVersion = state.activeVersion
    state.unconfirmedForegroundBoots = 0
    state.evaluatingInProgress = false
    state.failedLaunches = 0
    if launchStatus != "rolled_back" {
      launchStatus = "ok"
    }
    // Until this is saved, the state on disk can still need a bundle that this one no longer knows.
    if persistLocked() { pruneBundlesLocked(fingerprint: config.fingerprint) }
  }

  public func recordVerifiedPolicy(revision: Int, minMajor: Int?, storeUrl: String?) {
    lock.lock()
    defer { lock.unlock() }
    guard config != nil, !stateLoadUnreadable else { return }
    let before = state
    state.lastVerifiedPolicyRevision = max(revision, state.lastVerifiedPolicyRevision)
    state.cachedMinMajor = minMajor ?? 0
    state.cachedStoreUrl = storeUrl
    // Most checks find nothing new, and a write makes the app wait.
    if state != before { persistLocked() }
  }

  public func recordVerifiedTrack(revision: Int, releases: [HanzioOtaVerifiedReleaseRecord]) {
    lock.lock()
    defer { lock.unlock() }
    guard config != nil, !stateLoadUnreadable else { return }
    verifiedReleasesBySha.removeAll()
    for rel in releases {
      verifiedReleasesBySha[rel.sha256] = rel
    }
    if revision > state.lastVerifiedTrackRevision {
      state.lastVerifiedTrackRevision = revision
      persistLocked()
    }
  }

  public func verifiedRelease(forSha256 sha256: String) -> HanzioOtaVerifiedReleaseRecord? {
    lock.lock()
    defer { lock.unlock() }
    return verifiedReleasesBySha[sha256]
  }

  /// Keeps the files of this update until `releaseDownload`, also while the running one cleans up.
  public func protectDownload(_ release: HanzioOtaVerifiedReleaseRecord) {
    lock.lock()
    defer { lock.unlock() }
    downloads.append(release)
  }

  public func releaseDownload(_ release: HanzioOtaVerifiedReleaseRecord) {
    lock.lock()
    defer { lock.unlock() }
    if let index = downloads.firstIndex(of: release) { downloads.remove(at: index) }
  }

  /// Skips this update for a day, because its download wasn't the signed file.
  public func rejectRelease(sha256: String) {
    lock.lock()
    defer { lock.unlock() }
    guard config != nil, !stateLoadUnreadable else { return }
    state.rejectedDownloads = activeRejectionsLocked()
    state.rejectedDownloads[sha256] = now()
    persistLocked()
  }

  /// The updates this phone must not install: they crashed, or their download was wrong today.
  public func blockedSha256s() -> [String] {
    lock.lock()
    defer { lock.unlock() }
    let crashed = state.blacklistedSha256s
    return crashed + activeRejectionsLocked().keys.filter { !crashed.contains($0) }.sorted()
  }

  private func activeRejectionsLocked() -> [String: Int64] {
    let current = now()
    return state.rejectedDownloads.filter { (0..<rejectedDownloadMs).contains(current - $0.value) }
  }

  public func recordInstall(_ report: HanzioOtaInstallReport) {
    lock.lock()
    defer { lock.unlock() }
    guard config != nil, !stateLoadUnreadable else { return }
    state.lastInstall = report
    persistLocked()
  }

  /// The bytes of a bundle on this phone, or `nil` when it isn't there or is damaged.
  public func readBundle(sha256: String) -> Data? {
    lock.lock()
    defer { lock.unlock() }
    guard let config else { return nil }
    let file = bundleFileURL(fingerprint: config.fingerprint, sha256: sha256)
    guard let data = try? Data(contentsOf: file), HanzioOtaCrypto.sha256Hex(data) == sha256 else { return nil }
    return data
  }

  /// The smallest patch for a bundle that this phone has, with the bytes it applies to.
  public func findPatchBase(for release: HanzioOtaVerifiedReleaseRecord) -> (patch: HanzioOtaPatchRecord, base: Data)? {
    let patches = release.patches.filter { $0.size < release.size }.sorted { $0.size < $1.size }
    guard !patches.isEmpty else { return nil }
    lock.lock()
    let embeddedURL = embeddedBundleURL
    lock.unlock()
    let embedded = embeddedURL.flatMap { try? Data(contentsOf: $0) }
    let embeddedSha256 = embedded.map { HanzioOtaCrypto.sha256Hex($0) }
    for patch in patches {
      if let base = patch.fromSha256 == embeddedSha256 ? embedded : readBundle(sha256: patch.fromSha256) {
        return (patch, base)
      }
    }
    return nil
  }

  public func verifyBundle(sha256: String, expectedSize: Int, data: Data) throws {
    guard data.count == expectedSize, expectedSize > 0 else {
      throw HanzioOtaIntegrityError("Downloaded bundle size mismatch")
    }
    guard HanzioOtaCrypto.sha256Hex(data) == sha256 else {
      throw HanzioOtaIntegrityError("Downloaded bundle SHA-256 mismatch")
    }
  }

  /// Saves a bundle whose images and fonts are already here, and stages it for the next launch.
  public func stageDownloadedBundle(
    sha256: String,
    version: String,
    expectedSize: Int,
    data: Data,
    assets: [HanzioOtaVerifiedAssetRecord] = []
  ) throws {
    try verifyBundle(sha256: sha256, expectedSize: expectedSize, data: data)

    lock.lock()
    defer { lock.unlock() }
    guard let config, !stateLoadUnreadable else { return }

    for asset in assets {
      let attributes = try? fileManager.attributesOfItem(atPath: assetFileURL(sha256: asset.sha256).path)
      guard (attributes?[.size] as? NSNumber)?.intValue == asset.size else {
        throw NSError(domain: "HanzioOta", code: 8, userInfo: [NSLocalizedDescriptionKey: "Files of this OTA update are missing"])
      }
    }
    let dir = bundlesDirectoryURL(for: config.fingerprint)
    try fileManager.createDirectory(at: dir, withIntermediateDirectories: true)
    try writeAssetIndexLocked(fingerprint: config.fingerprint, bundleSha256: sha256, assets: assets)
    let tempURL = dir.appendingPathComponent(".tmp-\(UUID().uuidString).hbc")
    let finalURL = bundleFileURL(fingerprint: config.fingerprint, sha256: sha256)
    defer { try? fileManager.removeItem(at: tempURL) } // half a file would keep a full phone full
    try data.write(to: tempURL, options: [.atomic])
    if fileManager.fileExists(atPath: finalURL.path) {
      try fileManager.removeItem(at: finalURL)
    }
    try fileManager.moveItem(at: tempURL, to: finalURL)
    try stageLocked(sha256: sha256, version: version)
  }

  /// Returns `true` when an OTA asset file already exists on disk and matches its expected size and SHA-256.
  public func hasValidAsset(sha256: String, expectedSize: Int) -> Bool {
    guard expectedSize > 0 else { return false }
    let file = assetFileURL(sha256: sha256)
    guard let data = try? Data(contentsOf: file), data.count == expectedSize else { return false }
    return HanzioOtaCrypto.sha256Hex(data) == sha256
  }

  /// Verifies size & SHA-256 of downloaded OTA asset bytes and writes them atomically to `<baseDir>/assets/<sha256>`.
  public func saveDownloadedAsset(sha256: String, expectedSize: Int, data: Data) throws {
    guard data.count == expectedSize, expectedSize > 0 else {
      throw HanzioOtaIntegrityError("Downloaded OTA asset size mismatch")
    }
    guard HanzioOtaCrypto.sha256Hex(data) == sha256 else {
      throw HanzioOtaIntegrityError("Downloaded OTA asset SHA-256 mismatch")
    }
    guard config != nil, !stateLoadUnreadable else { return }
    let dir = assetsDirectoryURL
    try fileManager.createDirectory(at: dir, withIntermediateDirectories: true)
    let tempURL = dir.appendingPathComponent(".tmp-\(UUID().uuidString)")
    let finalURL = assetFileURL(sha256: sha256)
    defer { try? fileManager.removeItem(at: tempURL) }
    // Writing takes a while, and the app needs the lock too.
    try data.write(to: tempURL)
    lock.lock()
    defer { lock.unlock() }
    if fileManager.fileExists(atPath: finalURL.path) {
      try fileManager.removeItem(at: finalURL)
    }
    try fileManager.moveItem(at: tempURL, to: finalURL)
  }

  /// Writes the asset index for a bundle atomically so NitroUI can resolve its bitmap images and fonts on boot.
  private func writeAssetIndexLocked(
    fingerprint: String,
    bundleSha256: String,
    assets: [HanzioOtaVerifiedAssetRecord]
  ) throws {
    let indexURL = bundleAssetsIndexURL(fingerprint: fingerprint, sha256: bundleSha256)
    if assets.isEmpty {
      try? fileManager.removeItem(at: indexURL)
      return
    }
    let entries = assets.map {
      HanzioOtaStoredAssetEntry(kind: $0.kind, name: $0.name, scale: $0.scale, sha256: $0.sha256)
    }
    let encoded = try JSONEncoder().encode(entries)
    try encoded.write(to: indexURL, options: [.atomic])
  }

  /// Builds a thread-safe asset lookup table for the given active bundle SHA-256, or `nil` if it has no OTA assets.
  public func assetIndex(forBundleSha256 bundleSha256: String) -> HanzioOtaAssetIndex? {
    lock.lock()
    guard let config else {
      lock.unlock()
      return nil
    }
    let indexURL = bundleAssetsIndexURL(fingerprint: config.fingerprint, sha256: bundleSha256)
    let assetsDir = assetsDirectoryURL
    lock.unlock()

    guard
      let data = try? Data(contentsOf: indexURL),
      let entries = try? JSONDecoder().decode([HanzioOtaStoredAssetEntry].self, from: data),
      !entries.isEmpty
    else {
      return nil
    }

    var images: [String: [Int: URL]] = [:]
    var fonts: [String: URL] = [:]
    for entry in entries {
      let fileURL = assetsDir.appendingPathComponent(entry.sha256)
      guard fileManager.fileExists(atPath: fileURL.path) else { continue }
      if entry.kind == "font" {
        fonts[entry.name] = fileURL
      } else if entry.kind == "image" {
        let scale = max(1, min(3, entry.scale ?? 1))
        var byScale = images[entry.name] ?? [:]
        byScale[scale] = fileURL
        images[entry.name] = byScale
      }
    }
    let index = HanzioOtaAssetIndex(images: images, fonts: fonts)
    return index.isEmpty ? nil : index
  }

  /// Stages a bundle that is already on disk (along with all required OTA assets). Returns `false` when anything needs downloading.
  public func stageExistingBundle(
    sha256: String,
    version: String,
    requiredAssets: [HanzioOtaVerifiedAssetRecord] = []
  ) throws -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard let config, !stateLoadUnreadable else { return false }
    let file = bundleFileURL(fingerprint: config.fingerprint, sha256: sha256)
    guard let data = try? Data(contentsOf: file), HanzioOtaCrypto.sha256Hex(data) == sha256 else {
      return false
    }
    for asset in requiredAssets {
      let assetFile = assetFileURL(sha256: asset.sha256)
      guard
        let assetData = try? Data(contentsOf: assetFile),
        assetData.count == asset.size,
        HanzioOtaCrypto.sha256Hex(assetData) == asset.sha256
      else {
        return false
      }
    }
    try writeAssetIndexLocked(fingerprint: config.fingerprint, bundleSha256: sha256, assets: requiredAssets)
    try stageLocked(sha256: sha256, version: version)
    return true
  }

  public func stageRevertToEmbedded() {
    lock.lock()
    defer { lock.unlock() }
    guard config != nil, !stateLoadUnreadable else { return }
    state.stagedTargetSha256 = hanzioOtaEmbeddedTarget
    state.stagedVersion = nil
    persistLocked()
  }

  public func clearStagedTarget() {
    lock.lock()
    defer { lock.unlock() }
    guard config != nil, !stateLoadUnreadable, state.stagedTargetSha256 != nil else { return }
    clearStagedLocked()
    persistLocked()
  }

  /// Promote stagedTarget immediately (for mandatory OTA reload). Does NOT promote unconfirmed old bundle to lastKnownGood.
  @discardableResult
  public func promoteStagedForReload() -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard config != nil, !stateLoadUnreadable else { return false }
    guard let staged = state.stagedTargetSha256 else { return false }

    reloadPending = true
    pendingRollbackLaunch = false
    state.rolledBackSha256 = nil
    state.rolledBackVersion = nil
    state.rolledBackReason = nil

    promoteStagedLocked(staged)
    launchStatus = state.activeSha256 == nil ? "embedded" : "ok"
    persistLocked()
    return true
  }

  public func applyDevChannelSwitch(channel: String, pinnedSha256: String?) throws {
    lock.lock()
    defer { lock.unlock() }
    guard let config, config.allowDevMenu else {
      throw NSError(domain: "HanzioOta", code: 3, userInfo: [NSLocalizedDescriptionKey: "Dev menu is disabled on this build"])
    }
    guard Self.isValidChannel(channel) else {
      throw NSError(domain: "HanzioOta", code: 4, userInfo: [NSLocalizedDescriptionKey: "Invalid OTA channel name"])
    }
    guard !stateLoadUnreadable else { return }

    let currentChannel = state.channelOverride ?? config.channel
    if channel != currentChannel {
      state.lastKnownGoodSha256 = nil
      state.lastKnownGoodVersion = nil
      state.blacklistedSha256s = []
      state.rejectedDownloads = [:]
      state.lastVerifiedTrackRevision = 0
      state.lastVerifiedPolicyRevision = 0
      state.channelOverride = (channel == config.channel) ? nil : channel
    } else if let pin = pinnedSha256, pin != hanzioOtaEmbeddedTarget {
      state.blacklistedSha256s.removeAll { $0 == pin }
    }
    state.pinnedSha256 = pinnedSha256
    persistLocked()
  }

  public func resetDevTarget() -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard let config, config.allowDevMenu, !stateLoadUnreadable else { return false }
    pendingRollbackLaunch = false
    state.channelOverride = nil
    state.pinnedSha256 = nil
    state.lastKnownGoodSha256 = nil
    state.lastKnownGoodVersion = nil
    state.blacklistedSha256s = []
    state.rolledBackSha256 = nil
    state.rolledBackVersion = nil
    state.rolledBackReason = nil
    state.lastVerifiedTrackRevision = 0
    state.lastVerifiedPolicyRevision = 0
    state.stagedTargetSha256 = hanzioOtaEmbeddedTarget
    state.stagedVersion = nil
    launchStatus = "embedded"
    persistLocked()
    return true
  }

  // MARK: - Private helpers

  private func reconcileBinaryIdentityLocked(config: HanzioOtaStampedConfig) {
    if state.storedFingerprint != config.fingerprint {
      // Major / native binary changed: delete old fingerprint dirs & reset track revision (keep policy revision + installId).
      let bundlesRoot = baseDirectory.appendingPathComponent("bundles", isDirectory: true)
      if let children = try? fileManager.contentsOfDirectory(at: bundlesRoot, includingPropertiesForKeys: nil) {
        for child in children where child.lastPathComponent != config.fingerprint {
          try? fileManager.removeItem(at: child)
        }
      }
      state.storedFingerprint = config.fingerprint
      state.channelOverride = nil
      state.pinnedSha256 = nil
      state.lastVerifiedTrackRevision = 0
    } else if state.storedBuildId == config.buildId {
      return
    }

    // A new native build starts from its own bundle, even with the same fingerprint.
    state.storedBuildId = config.buildId
    activateLocked(nil, version: nil, confirmed: true)
    clearStagedLocked()
    state.lastKnownGoodSha256 = nil
    state.lastKnownGoodVersion = nil
    state.blacklistedSha256s = []
    state.rejectedDownloads = [:]
    state.rolledBackSha256 = nil
    state.rolledBackVersion = nil
    state.rolledBackReason = nil
    launchStatus = "embedded"
    persistLocked()
    pruneUnreferencedAssetsLocked()
  }

  /// Every switch of the active bundle goes through here, so no counter outlives its bundle.
  private func activateLocked(_ sha256: String?, version: String?, confirmed: Bool) {
    state.activeSha256 = sha256
    state.activeVersion = version
    state.confirmed = confirmed
    state.unconfirmedForegroundBoots = 0
    state.evaluatingInProgress = false
    state.failedLaunches = 0
    state.earlyCrashes = 0
  }

  private func stageLocked(sha256: String, version: String) throws {
    state.rejectedDownloads[sha256] = nil
    state.stagedTargetSha256 = sha256
    state.stagedVersion = version
    if !persistLocked() {
      clearStagedLocked()
      throw NSError(domain: "HanzioOta", code: 5, userInfo: [NSLocalizedDescriptionKey: "Could not save the OTA update on this device"])
    }
  }

  private func promoteStagedLocked(_ staged: String) {
    if staged == hanzioOtaEmbeddedTarget {
      activateLocked(nil, version: nil, confirmed: true)
      // The updates before this were withdrawn, so a rollback must not bring one back.
      state.lastKnownGoodSha256 = nil
      state.lastKnownGoodVersion = nil
    } else {
      activateLocked(staged, version: state.stagedVersion, confirmed: false)
    }
    clearStagedLocked()
  }

  private func clearStagedLocked() {
    state.stagedTargetSha256 = nil
    state.stagedVersion = nil
  }

  private func applyRollbackLocked(failedSha256: String, config: HanzioOtaStampedConfig, reason: String? = nil) {
    if !state.blacklistedSha256s.contains(failedSha256) {
      state.blacklistedSha256s.append(failedSha256)
    }
    if state.pinnedSha256 == failedSha256 {
      state.pinnedSha256 = nil
    }
    state.rolledBackSha256 = failedSha256
    state.rolledBackVersion = state.activeVersion
    if let trimmed = reason?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty {
      state.rolledBackReason = String(trimmed.prefix(512))
    } else {
      state.rolledBackReason = nil
    }

    activateLastKnownGoodLocked(config: config)
    launchStatus = "rolled_back"
    persistLocked()
  }

  /// The update that worked before, or the bundle inside the app.
  private func activateLastKnownGoodLocked(config: HanzioOtaStampedConfig) {
    if let lkg = state.lastKnownGoodSha256,
       !state.blacklistedSha256s.contains(lkg),
       fileManager.fileExists(atPath: bundleFileURL(fingerprint: config.fingerprint, sha256: lkg).path) {
      activateLocked(lkg, version: state.lastKnownGoodVersion, confirmed: true)
    } else {
      activateLocked(nil, version: nil, confirmed: true)
    }
  }

  private func pruneBundlesLocked(fingerprint: String) {
    let dir = bundlesDirectoryURL(for: fingerprint)
    if let entries = try? fileManager.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) {
      var keep = Set<String>()
      let used = [state.activeSha256, state.lastKnownGoodSha256, state.stagedTargetSha256].compactMap { $0 }
      for sha in used + downloads.map(\.sha256)
      where sha != hanzioOtaEmbeddedTarget {
        keep.insert("\(sha).hbc")
        keep.insert("\(sha).assets.json")
      }
      for entry in entries where !keep.contains(entry.lastPathComponent) {
        try? fileManager.removeItem(at: entry)
      }
    }
    pruneUnreferencedAssetsLocked()
  }

  private func pruneUnreferencedAssetsLocked() {
    let assetsDir = assetsDirectoryURL
    guard let assetFiles = try? fileManager.contentsOfDirectory(at: assetsDir, includingPropertiesForKeys: nil),
          !assetFiles.isEmpty else {
      return
    }
    var referenced = Set(downloads.flatMap(\.assets).map(\.sha256))
    let bundlesRoot = baseDirectory.appendingPathComponent("bundles", isDirectory: true)
    if let fpDirs = try? fileManager.contentsOfDirectory(at: bundlesRoot, includingPropertiesForKeys: nil) {
      for fpDir in fpDirs {
        guard let files = try? fileManager.contentsOfDirectory(at: fpDir, includingPropertiesForKeys: nil) else {
          continue
        }
        for file in files where file.lastPathComponent.hasSuffix(".assets.json") {
          guard
            let data = try? Data(contentsOf: file),
            let entries = try? JSONDecoder().decode([HanzioOtaStoredAssetEntry].self, from: data)
          else {
            continue
          }
          for entry in entries {
            referenced.insert(entry.sha256)
          }
        }
      }
    }
    for file in assetFiles where !referenced.contains(file.lastPathComponent) {
      let modified = (try? fileManager.attributesOfItem(atPath: file.path))?[.modificationDate] as? Date
      let age = now() - Int64((modified ?? .distantPast).timeIntervalSince1970 * 1000)
      if !(0..<unusedAssetMs).contains(age) { try? fileManager.removeItem(at: file) }
    }
  }

  private func ensureNoBackupDirectory() {
    try? fileManager.createDirectory(at: baseDirectory, withIntermediateDirectories: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    var mutableURL = baseDirectory
    try? mutableURL.setResourceValues(values)
  }

  /// Returns `false` when the state on disk is still the old one.
  @discardableResult
  private func persistLocked() -> Bool {
    guard !stateLoadUnreadable else { return false }
    ensureNoBackupDirectory()
    do {
      try JSONEncoder().encode(state).write(to: stateFileURL, options: [.atomic])
      return true
    } catch {
      return false
    }
  }
}
