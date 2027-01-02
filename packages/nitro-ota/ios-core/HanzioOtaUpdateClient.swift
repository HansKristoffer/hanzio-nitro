public import Foundation

/// One HTTPS request. Tests replace it. `onBytes` gets the size of every piece of the body.
public typealias HanzioOtaFetch = @Sendable (
  _ url: URL, _ isDownload: Bool, _ onBytes: @escaping @Sendable (Int) -> Void
) async throws -> (status: Int, body: Data)

public struct HanzioOtaDownloadError: LocalizedError {
  public let errorDescription: String?

  init(_ message: String) {
    errorDescription = message
  }
}

public struct HanzioOtaManifests: @unchecked Sendable {
  public var policyJson = ""
  public var trackJson = ""
  public var offline = false
  public var verificationError = ""
  public var track: [String: Any]?
}

/// Reads the signed files and installs updates. Used by JavaScript, and without it after a crash.
public final class HanzioOtaUpdateClient: @unchecked Sendable {
  private let store: HanzioOtaStore
  private let fetch: HanzioOtaFetch

  public init(store: HanzioOtaStore, fetch: @escaping HanzioOtaFetch = HanzioOtaHttp.fetch) {
    self.store = store
    self.fetch = fetch
  }

  public func fetchManifests() async -> HanzioOtaManifests {
    var result = HanzioOtaManifests()
    guard let config = store.config else { return result }
    let channel = store.effectiveChannel
    let snap = store.currentSnapshot().state

    // Both at once, which halves the wait.
    async let policyFetch = tryGet("\(channel)/policy.json")
    async let trackFetch = tryGet("\(channel)/tracks/\(config.fingerprint).json")
    let (policyResponse, trackResponse) = await (policyFetch, trackFetch)
    result.offline = [policyResponse, trackResponse].contains { response in
      guard let status = response?.status else { return true }
      return status != 200 && status != 404
    }

    if let policyResponse, policyResponse.status == 200 {
      do {
        // Production keys only. A preview key can't force a store update.
        let verified = try HanzioOtaCrypto.verifyEnvelope(
          envelopeData: policyResponse.body,
          expectedKind: "policy",
          trustedPublicKeys: config.publicKeys,
          expectedApp: config.app,
          expectedPlatform: config.platform,
          expectedChannel: channel,
          minRevision: snap.lastVerifiedPolicyRevision
        )
        store.recordVerifiedPolicy(
          revision: verified.revision,
          minMajor: (verified.jsonObject["minMajor"] as? NSNumber)?.intValue,
          storeUrl: verified.jsonObject["storeUrl"] as? String
        )
        result.policyJson = verified.rawJsonString
      } catch {
        result.verificationError = error.localizedDescription
        return result
      }
    }

    if let trackResponse, trackResponse.status == 200 {
      do {
        let verified = try verifyTrack(
          config: config, channel: channel, body: trackResponse.body, minRevision: snap.lastVerifiedTrackRevision)
        store.recordVerifiedTrack(revision: verified.revision, releases: Self.parseReleases(from: verified.jsonObject))
        result.trackJson = verified.rawJsonString
        result.track = verified.jsonObject
      } catch {
        result.verificationError = error.localizedDescription
      }
    }
    return result
  }

  /// The signed list of updates of another channel, for the developer menu.
  public func fetchTrack(channel: String) async throws -> HanzioOtaVerifiedEnvelope {
    let config = try requireConfig()
    let response = try await get("\(channel)/tracks/\(config.fingerprint).json")
    guard response.status == 200 else {
      throw HanzioOtaDownloadError("No compatible track found on channel \(channel) (HTTP \(response.status)).")
    }
    return try verifyTrack(config: config, channel: channel, body: response.body, minRevision: 0)
  }

  public func fetchDevIndex() async throws -> String {
    let config = try requireConfig()
    let response = try await get("dev-index.json")
    guard response.status == 200 else {
      throw HanzioOtaDownloadError("Failed to fetch dev-index.json (HTTP \(response.status)).")
    }
    return try HanzioOtaCrypto.verifyEnvelope(
      envelopeData: response.body,
      expectedKind: "dev-index",
      trustedPublicKeys: store.trustedKeysForDevIndex(),
      expectedApp: config.app,
      expectedPlatform: config.platform
    ).rawJsonString
  }

  /// Downloads what this phone doesn't have yet and stages the update for the next launch.
  /// `onVerified` runs once everything is here, right before the update is staged.
  public func install(
    _ release: HanzioOtaVerifiedReleaseRecord,
    afterCrash: Bool = false,
    onVerified: () throws -> Void = {},
    onProgress: @escaping @Sendable (_ downloaded: Int64, _ total: Int64) -> Void = { _, _ in }
  ) async throws {
    store.protectDownload(release)
    defer { store.releaseDownload(release) }
    if try store.stageExistingBundle(sha256: release.sha256, version: release.version, requiredAssets: release.assets) {
      try onVerified()
      return
    }

    let startedAt = Date()
    let progress = Progress(onProgress)
    var method = "full"
    func report(_ error: (any Error)?) {
      let finishedAt = Date()
      store.recordInstall(
        HanzioOtaInstallReport(
          sha256: release.sha256,
          version: release.version,
          outcome: error == nil ? "staged" : "failed",
          method: method,
          afterCrash: afterCrash,
          downloadedBytes: progress.downloaded,
          durationMs: max(0, Int64(finishedAt.timeIntervalSince(startedAt) * 1000)),
          finishedAtMs: Int64(finishedAt.timeIntervalSince1970 * 1000),
          error: error.map { String($0.localizedDescription.prefix(512)) }
        )
      )
    }

    do {
      var seen = Set<String>()
      let assets = release.assets.filter {
        seen.insert($0.sha256).inserted && !store.hasValidAsset(sha256: $0.sha256, expectedSize: $0.size)
      }
      let hasBundle = store.readBundle(sha256: release.sha256) != nil
      let patch = hasBundle ? nil : store.findPatchBase(for: release)
      let bundleSize = hasBundle ? 0 : patch?.patch.size ?? release.size
      progress.total = Int64(assets.reduce(bundleSize) { $0 + $1.size })

      for asset in assets {
        let data = try await download(asset.url, "OTA asset \(asset.name)", progress)
        try store.saveDownloadedAsset(sha256: asset.sha256, expectedSize: asset.size, data: data)
      }
      if hasBundle {
        method = "assets"
        guard try store.stageExistingBundle(
          sha256: release.sha256, version: release.version, requiredAssets: release.assets)
        else { throw HanzioOtaDownloadError("The files of this OTA update are gone again") }
        try onVerified()
      } else {
        var bundle: Data?
        if let patch { bundle = await applyPatch(patch.patch, to: patch.base, release: release, progress: progress) }
        if bundle != nil { method = "patch" }
        let data: Data
        if let bundle { data = bundle } else { data = try await download(release.url, "OTA bundle", progress) }
        try store.verifyBundle(sha256: release.sha256, expectedSize: release.size, data: data)
        try onVerified()
        try store.stageDownloadedBundle(
          sha256: release.sha256,
          version: release.version,
          expectedSize: release.size,
          data: data,
          assets: release.assets
        )
      }
      report(nil)
    } catch {
      // The same bad file would come back on every check.
      if error is HanzioOtaIntegrityError { store.rejectRelease(sha256: release.sha256) }
      report(error)
      throw error
    }
  }

  /// Looks for a fix after a crash, without JavaScript, because the app may not live long enough for
  /// its own check. What it finds starts with the next launch.
  public func recover() async throws {
    guard let config = store.config else { return }
    let manifests = await fetchManifests()
    guard manifests.verificationError.isEmpty else { return }
    let state = store.currentSnapshot().state
    let action = HanzioOtaSelection.select(
      HanzioOtaSelection.Input(
        major: config.major,
        // Without a policy on the server this is the saved one, which is what an offline check uses too.
        minMajor: manifests.policyJson.isEmpty && !manifests.offline ? 0 : state.cachedMinMajor,
        activeSha256: state.activeSha256,
        pinnedSha256: state.pinnedSha256,
        allowDevMenu: config.allowDevMenu,
        installId: state.installId,
        blockedSha256s: Set(store.blockedSha256s()),
        includedRelease: config.includedRelease
      ),
      track: manifests.track
    )
    switch action {
    case .none:
      break
    case .revertToEmbedded:
      store.stageRevertToEmbedded()
    case .install(let sha256):
      if let release = store.verifiedRelease(forSha256: sha256) { try await install(release, afterCrash: true) }
    }
  }

  /// `nil` when the patch is no good. Then the whole bundle is downloaded.
  private func applyPatch(
    _ patch: HanzioOtaPatchRecord,
    to base: Data,
    release: HanzioOtaVerifiedReleaseRecord,
    progress: Progress
  ) async -> Data? {
    do {
      let data = try await download(patch.url, "OTA patch", progress)
      guard data.count == patch.size, HanzioOtaCrypto.sha256Hex(data) == patch.sha256 else {
        throw HanzioOtaPatchError.damaged
      }
      let bundle = try HanzioOtaPatch.apply(old: base, patch: data, expectedSize: release.size)
      try store.verifyBundle(sha256: release.sha256, expectedSize: release.size, data: bundle)
      return bundle
    } catch {
      progress.total += Int64(release.size)
      return nil
    }
  }

  private func download(_ urlString: String, _ what: String, _ progress: Progress) async throws -> Data {
    guard let url = URL(string: urlString) else { throw HanzioOtaDownloadError("Invalid URL of \(what).") }
    let response = try await fetch(url, true) { progress.add($0) }
    guard response.status == 200 else {
      throw HanzioOtaDownloadError("Failed to download \(what) (HTTP \(response.status)).")
    }
    return response.body
  }

  private func verifyTrack(
    config: HanzioOtaStampedConfig, channel: String, body: Data, minRevision: Int
  ) throws -> HanzioOtaVerifiedEnvelope {
    try HanzioOtaCrypto.verifyEnvelope(
      envelopeData: body,
      expectedKind: "track",
      // Preview keys count only on other channels, and only with the developer menu.
      trustedPublicKeys: store.trustedKeysForChannel(channel),
      expectedApp: config.app,
      expectedPlatform: config.platform,
      expectedChannel: channel,
      expectedFingerprint: config.fingerprint,
      expectedMajor: config.major,
      minRevision: minRevision
    )
  }

  private func requireConfig() throws -> HanzioOtaStampedConfig {
    guard let config = store.config else { throw HanzioOtaDownloadError("OTA is disabled on this build.") }
    return config
  }

  private func get(_ path: String) async throws -> (status: Int, body: Data) {
    let config = try requireConfig()
    let base = config.baseUrl.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    guard let url = URL(string: "\(base)/\(config.app)/\(config.platform)/\(path)") else {
      throw HanzioOtaDownloadError("Invalid OTA URL for \(path).")
    }
    return try await fetch(url, false) { _ in }
  }

  private func tryGet(_ path: String) async -> (status: Int, body: Data)? {
    try? await get(path)
  }

  /// The pieces of one file arrive one after another, and the files too.
  private final class Progress: @unchecked Sendable {
    var total: Int64 = 0
    private(set) var downloaded: Int64 = 0
    private var reported: Int64 = 0
    private let onProgress: @Sendable (Int64, Int64) -> Void

    init(_ onProgress: @escaping @Sendable (Int64, Int64) -> Void) {
      self.onProgress = onProgress
    }

    func add(_ bytes: Int) {
      downloaded += Int64(bytes)
      // At most about a hundred calls into JavaScript.
      if downloaded - reported < total / 100 && downloaded < total { return }
      reported = downloaded
      onProgress(downloaded, max(total, downloaded))
    }
  }

  // MARK: - Reading the signed track

  public static func parseReleases(from track: [String: Any]) -> [HanzioOtaVerifiedReleaseRecord] {
    objects(track, "releases").compactMap { item in
      guard
        let sha256 = text(item, "sha256"),
        let version = text(item, "version"),
        let size = size(item),
        let url = text(item, "url")
      else { return nil }
      return HanzioOtaVerifiedReleaseRecord(
        sha256: sha256,
        version: version,
        size: size,
        url: url,
        assets: parseAssets(from: item),
        patches: parsePatches(from: item)
      )
    }
  }

  private static func parseAssets(from release: [String: Any]) -> [HanzioOtaVerifiedAssetRecord] {
    objects(release, "assets").compactMap { entry in
      guard
        let kind = text(entry, "kind"), kind == "image" || kind == "font",
        let name = text(entry, "name"),
        let sha256 = text(entry, "sha256"),
        let size = size(entry),
        let url = text(entry, "url")
      else { return nil }
      let scale = (entry["scale"] as? NSNumber)?.intValue
      return HanzioOtaVerifiedAssetRecord(kind: kind, name: name, scale: scale, sha256: sha256, size: size, url: url)
    }
  }

  private static func parsePatches(from release: [String: Any]) -> [HanzioOtaPatchRecord] {
    objects(release, "patches").compactMap { entry in
      guard
        let fromSha256 = text(entry, "fromSha256"),
        let sha256 = text(entry, "sha256"),
        let size = size(entry),
        let url = text(entry, "url")
      else { return nil }
      return HanzioOtaPatchRecord(fromSha256: fromSha256, sha256: sha256, size: size, url: url)
    }
  }

  private static func objects(_ parent: [String: Any], _ key: String) -> [[String: Any]] {
    parent[key] as? [[String: Any]] ?? []
  }

  private static func text(_ object: [String: Any], _ key: String) -> String? {
    guard let value = object[key] as? String, !value.isEmpty else { return nil }
    return value
  }

  private static func size(_ object: [String: Any]) -> Int? {
    guard let value = (object["size"] as? NSNumber)?.intValue, value > 0 else { return nil }
    return value
  }
}

/// `URLSession` with a delegate, because its async functions don't tell how far a download is.
public final class HanzioOtaHttp: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  private struct Transfer {
    var body = Data()
    let onBytes: @Sendable (Int) -> Void
    let continuation: CheckedContinuation<(status: Int, body: Data), any Error>
  }

  private static let manifests = HanzioOtaHttp(stallTimeout: 15, totalTimeout: 60)
  /// A bundle is several MB, which takes minutes on a bad connection. It only has to keep moving.
  private static let downloads = HanzioOtaHttp(stallTimeout: 60, totalTimeout: 15 * 60)

  private let lock = NSLock()
  private var transfers: [Int: Transfer] = [:]
  private var session: URLSession?

  private init(stallTimeout: TimeInterval, totalTimeout: TimeInterval) {
    super.init()
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = stallTimeout
    configuration.timeoutIntervalForResource = totalTimeout
    session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
  }

  public static let fetch: HanzioOtaFetch = { url, isDownload, onBytes in
    try await (isDownload ? downloads : manifests).get(url, onBytes: onBytes)
  }

  private func get(_ url: URL, onBytes: @escaping @Sendable (Int) -> Void) async throws -> (status: Int, body: Data) {
    guard url.scheme?.lowercased() == "https", let session else {
      throw HanzioOtaDownloadError("Refusing non-HTTPS OTA URL.")
    }
    return try await withCheckedThrowingContinuation { continuation in
      let task = session.dataTask(with: url)
      lock.lock()
      transfers[task.taskIdentifier] = Transfer(onBytes: onBytes, continuation: continuation)
      lock.unlock()
      task.resume()
    }
  }

  public func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    lock.lock()
    transfers[dataTask.taskIdentifier]?.body.append(data)
    let onBytes = transfers[dataTask.taskIdentifier]?.onBytes
    lock.unlock()
    onBytes?(data.count)
  }

  public func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
    lock.lock()
    let transfer = transfers.removeValue(forKey: task.taskIdentifier)
    lock.unlock()
    guard let transfer else { return }
    if let error {
      transfer.continuation.resume(throwing: error)
    } else {
      let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
      transfer.continuation.resume(returning: (status, transfer.body))
    }
  }
}
