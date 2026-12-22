internal import Foundation
internal import HanzioOtaCore
internal import NitroModules

final class HybridHanzioOta: HybridHanzioOtaSpec {
  private let session = HybridHanzioOta.makeSession(stallTimeout: 15, totalTimeout: 60)
  /// A bundle is several MB, which takes minutes on a bad connection. It only has to keep moving.
  private let bundleSession = HybridHanzioOta.makeSession(stallTimeout: 60, totalTimeout: 15 * 60)

  private static func makeSession(stallTimeout: TimeInterval, totalTimeout: TimeInterval) -> URLSession {
    let cfg = URLSessionConfiguration.ephemeral
    cfg.timeoutIntervalForRequest = stallTimeout
    cfg.timeoutIntervalForResource = totalTimeout
    return URLSession(configuration: cfg)
  }

  override init() throws {
    try super.init()
  }

  func getState() throws -> NativeOtaState {
    let store = HanzioOtaBoot.store
    let snapshot = store.currentSnapshot()
    let config = store.config
    let st = snapshot.state
    let blacklistData = (try? JSONEncoder().encode(st.blacklistedSha256s)) ?? Data("[]".utf8)
    let blacklistJson = String(data: blacklistData, encoding: .utf8) ?? "[]"

    return NativeOtaState(
      activeSha256: st.activeSha256 ?? "",
      activeVersion: st.activeVersion ?? "",
      major: Double(config?.major ?? 0),
      fingerprint: config?.fingerprint ?? "",
      channel: store.effectiveChannel,
      defaultChannel: config?.channel ?? "",
      allowDevMenu: config?.allowDevMenu ?? false,
      pinnedSha256: st.pinnedSha256 ?? "",
      installId: st.installId,
      launchStatus: snapshot.launchStatus,
      rolledBackSha256: st.rolledBackSha256 ?? "",
      rolledBackVersion: st.rolledBackVersion ?? "",
      stagedTargetSha256: st.stagedTargetSha256 ?? "",
      blacklistedSha256sJson: blacklistJson,
      cachedMinMajor: Double(st.cachedMinMajor),
      cachedStoreUrl: st.cachedStoreUrl ?? ""
    )
  }

  func markReady() throws {
    HanzioOtaBoot.cancelWatchdog()
    HanzioOtaBoot.store.markReady()
  }

  func reportBootError(reason: String) throws {
    _ = reason
    if HanzioOtaBoot.store.triggerRollback(onlyIfUnconfirmed: true) {
      HanzioOtaBoot.requestReload()
    }
  }

  func fetchVerifiedManifests() throws -> any Promise<NativeVerifiedFetch> {
    .async { [session] in
      let store = HanzioOtaBoot.store
      guard let config = store.config else {
        return NativeVerifiedFetch(policyJson: "", trackJson: "", offline: false, verificationError: "")
      }

      let channel = store.effectiveChannel
      let snap = store.currentSnapshot().state
      let base = config.baseUrl.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
      let policyURLString = "\(base)/\(config.app)/\(config.platform)/\(channel)/policy.json"
      let trackURLString = "\(base)/\(config.app)/\(config.platform)/\(channel)/tracks/\(config.fingerprint).json"

      var policyJson = ""
      var trackJson = ""
      var offline = false
      var verificationError = ""

      // 1. Policy fetch (always verified against production/staging publicKeys only).
      if let url = URL(string: policyURLString), url.scheme?.lowercased() == "https" {
        do {
          let (data, response) = try await session.data(from: url)
          let status = (response as? HTTPURLResponse)?.statusCode ?? 0
          if status == 200 {
            let verified = try HanzioOtaCrypto.verifyEnvelope(
              envelopeData: data,
              expectedKind: "policy",
              trustedPublicKeys: config.publicKeys,
              expectedApp: config.app,
              expectedPlatform: config.platform,
              expectedChannel: channel,
              minRevision: snap.lastVerifiedPolicyRevision
            )
            policyJson = verified.rawJsonString
            let minMajor = (verified.jsonObject["minMajor"] as? NSNumber)?.intValue
            let storeUrl = verified.jsonObject["storeUrl"] as? String
            store.recordVerifiedPolicy(revision: verified.revision, minMajor: minMajor, storeUrl: storeUrl)
          } else if status != 404 {
            offline = true
          }
        } catch let err as HanzioOtaCryptoError {
          verificationError = err.localizedDescription
        } catch {
          offline = true
        }
      } else {
        verificationError = "Refusing non-HTTPS OTA policy URL."
      }

      // 2. Track fetch (accepts previewPublicKeys ONLY on non-default channels when allowDevMenu == true).
      if verificationError.isEmpty {
        if let url = URL(string: trackURLString), url.scheme?.lowercased() == "https" {
          do {
            let (data, response) = try await session.data(from: url)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if status == 200 {
              let verified = try HanzioOtaCrypto.verifyEnvelope(
                envelopeData: data,
                expectedKind: "track",
                trustedPublicKeys: store.trustedKeysForChannel(channel),
                expectedApp: config.app,
                expectedPlatform: config.platform,
                expectedChannel: channel,
                expectedFingerprint: config.fingerprint,
                expectedMajor: config.major,
                minRevision: snap.lastVerifiedTrackRevision
              )
              trackJson = verified.rawJsonString
              let releases = Self.parseReleaseRecords(from: verified.jsonObject)
              store.recordVerifiedTrack(revision: verified.revision, releases: releases)
            } else if status != 404 {
              offline = true
            }
          } catch let err as HanzioOtaCryptoError {
            verificationError = err.localizedDescription
          } catch {
            offline = true
          }
        } else {
          verificationError = "Refusing non-HTTPS OTA track URL."
        }
      }

      return NativeVerifiedFetch(
        policyJson: policyJson,
        trackJson: trackJson,
        offline: offline,
        verificationError: verificationError
      )
    }
  }

  func downloadRelease(sha256: String) throws -> any Promise<Bool> {
    .async { [bundleSession] in
      let store = HanzioOtaBoot.store
      guard let record = store.verifiedRelease(forSha256: sha256) else {
        throw RuntimeError("Release \(sha256) was not present in the last natively verified track.")
      }
      if try store.stageExistingBundle(sha256: record.sha256, version: record.version) {
        return true
      }
      guard let url = URL(string: record.url), url.scheme?.lowercased() == "https" else {
        throw RuntimeError("Refusing non-HTTPS OTA bundle URL.")
      }
      let (data, response) = try await bundleSession.data(from: url)
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      guard status == 200 else {
        throw RuntimeError("Failed to download OTA bundle (HTTP \(status)).")
      }
      try store.stageDownloadedBundle(
        sha256: record.sha256,
        version: record.version,
        expectedSize: record.size,
        data: data
      )
      return true
    }
  }

  func stageRevertToEmbedded() throws {
    HanzioOtaBoot.store.stageRevertToEmbedded()
  }

  func clearStagedTarget() throws {
    HanzioOtaBoot.store.clearStagedTarget()
  }

  func applyStagedAndReload() throws {
    if HanzioOtaBoot.store.promoteStagedForReload() {
      HanzioOtaBoot.requestReload()
    }
  }

  func sha256Hex(input: String) throws -> String {
    HanzioOtaCrypto.sha256Hex(input)
  }

  func fetchDevIndex() throws -> any Promise<String> {
    .async { [session] in
      let store = HanzioOtaBoot.store
      guard let config = store.config, config.allowDevMenu else {
        throw RuntimeError("Dev menu is disabled on this build.")
      }
      let base = config.baseUrl.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
      let urlString = "\(base)/\(config.app)/\(config.platform)/dev-index.json"
      guard let url = URL(string: urlString), url.scheme?.lowercased() == "https" else {
        throw RuntimeError("Invalid dev-index URL.")
      }
      let (data, response) = try await session.data(from: url)
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      guard status == 200 else {
        throw RuntimeError("Failed to fetch dev-index.json (HTTP \(status)).")
      }
      let verified = try HanzioOtaCrypto.verifyEnvelope(
        envelopeData: data,
        expectedKind: "dev-index",
        trustedPublicKeys: store.trustedKeysForDevIndex(),
        expectedApp: config.app,
        expectedPlatform: config.platform
      )
      return verified.rawJsonString
    }
  }

  func setDevTarget(channel: String, pinnedSha256: String) throws -> any Promise<Bool> {
    .async { [session, bundleSession] in
      let store = HanzioOtaBoot.store
      guard let config = store.config, config.allowDevMenu else {
        throw RuntimeError("Dev menu is disabled on this build.")
      }
      guard HanzioOtaStore.isValidChannel(channel) else {
        throw RuntimeError("Invalid OTA channel name: \(channel)")
      }
      let pinValue: String? = pinnedSha256.isEmpty ? nil : pinnedSha256

      if pinValue == hanzioOtaEmbeddedTarget {
        try store.applyDevChannelSwitch(channel: channel, pinnedSha256: pinValue)
        store.stageRevertToEmbedded()
        if store.promoteStagedForReload() {
          HanzioOtaBoot.requestReload()
        }
        return true
      }

      // Fetch and verify the target track + bundle BEFORE mutating persisted channel/LKG state.
      let base = config.baseUrl.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
      let trackURLString = "\(base)/\(config.app)/\(config.platform)/\(channel)/tracks/\(config.fingerprint).json"
      guard let url = URL(string: trackURLString), url.scheme?.lowercased() == "https" else {
        throw RuntimeError("Invalid channel track URL.")
      }
      let (data, response) = try await session.data(from: url)
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      guard status == 200 else {
        throw RuntimeError("No compatible track found on channel \(channel) (HTTP \(status)).")
      }
      let verified = try HanzioOtaCrypto.verifyEnvelope(
        envelopeData: data,
        expectedKind: "track",
        trustedPublicKeys: store.trustedKeysForChannel(channel),
        expectedApp: config.app,
        expectedPlatform: config.platform,
        expectedChannel: channel,
        expectedFingerprint: config.fingerprint,
        expectedMajor: config.major
      )
      let releases = Self.parseReleaseRecords(from: verified.jsonObject)

      let target: HanzioOtaVerifiedReleaseRecord? =
        pinValue != nil ? releases.first(where: { $0.sha256 == pinValue }) : releases.first
      if pinValue != nil && target == nil {
        throw RuntimeError("Pinned release \(pinValue!) was not found on channel \(channel).")
      }

      guard let selected = target else {
        try store.applyDevChannelSwitch(channel: channel, pinnedSha256: nil)
        store.recordVerifiedTrack(revision: verified.revision, releases: releases)
        store.stageRevertToEmbedded()
        if store.promoteStagedForReload() {
          HanzioOtaBoot.requestReload()
        }
        return true
      }

      guard let bundleURL = URL(string: selected.url), bundleURL.scheme?.lowercased() == "https" else {
        throw RuntimeError("Refusing non-HTTPS OTA bundle URL.")
      }
      let (bundleData, bundleRes) = try await bundleSession.data(from: bundleURL)
      let bundleStatus = (bundleRes as? HTTPURLResponse)?.statusCode ?? 0
      guard bundleStatus == 200 else {
        throw RuntimeError("Failed to download OTA bundle (HTTP \(bundleStatus)).")
      }
      guard bundleData.count == selected.size, selected.size > 0 else {
        throw RuntimeError("Downloaded OTA bundle size mismatch.")
      }
      guard HanzioOtaCrypto.sha256Hex(bundleData) == selected.sha256 else {
        throw RuntimeError("Downloaded OTA bundle SHA-256 mismatch.")
      }

      try store.applyDevChannelSwitch(channel: channel, pinnedSha256: pinValue)
      store.recordVerifiedTrack(revision: verified.revision, releases: releases)
      try store.stageDownloadedBundle(
        sha256: selected.sha256,
        version: selected.version,
        expectedSize: selected.size,
        data: bundleData
      )
      if store.promoteStagedForReload() {
        HanzioOtaBoot.requestReload()
      }
      return true
    }
  }

  func resetDevTarget() throws {
    if HanzioOtaBoot.store.resetDevTarget() {
      _ = HanzioOtaBoot.store.promoteStagedForReload()
      HanzioOtaBoot.requestReload()
    }
  }

  private static func parseReleaseRecords(from jsonObject: [String: Any]) -> [HanzioOtaVerifiedReleaseRecord] {
    guard let list = jsonObject["releases"] as? [[String: Any]] else { return [] }
    return list.compactMap { item in
      guard
        let sha256 = item["sha256"] as? String, !sha256.isEmpty,
        let version = item["version"] as? String, !version.isEmpty,
        let size = (item["size"] as? NSNumber)?.intValue, size > 0,
        let url = item["url"] as? String, !url.isEmpty
      else {
        return nil
      }
      return HanzioOtaVerifiedReleaseRecord(sha256: sha256, version: version, size: size, url: url)
    }
  }
}
