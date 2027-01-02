internal import Foundation
internal import HanzioOtaCore
internal import NitroModules

final class HybridHanzioOta: HybridHanzioOtaSpec {
  override init() throws {
    try super.init()
  }

  func getState() throws -> NativeOtaState {
    let store = HanzioOtaBoot.store
    let snapshot = store.currentSnapshot()
    let config = store.config
    let st = snapshot.state
    let blacklistData = (try? JSONEncoder().encode(store.blockedSha256s())) ?? Data("[]".utf8)
    let blacklistJson = String(data: blacklistData, encoding: .utf8) ?? "[]"

    let lastInstall = st.lastInstall.flatMap { try? JSONEncoder().encode($0) } ?? Data()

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
      rolledBackReason: st.rolledBackReason ?? "",
      stagedTargetSha256: st.stagedTargetSha256 ?? "",
      blacklistedSha256sJson: blacklistJson,
      cachedMinMajor: Double(st.cachedMinMajor),
      cachedStoreUrl: st.cachedStoreUrl ?? "",
      includedRelease: config?.includedRelease ?? "",
      lastInstallJson: String(data: lastInstall, encoding: .utf8) ?? ""
    )
  }

  func markReady() throws {
    HanzioOtaBoot.cancelWatchdog()
    HanzioOtaBoot.store.markReady()
  }

  func reportBootError(reason: String) throws {
    HanzioOtaBoot.rollBackUnlessReady(reason: reason)
  }

  func fetchVerifiedManifests() throws -> any Promise<NativeVerifiedFetch> {
    .async {
      let fetched = await Self.client().fetchManifests()
      return NativeVerifiedFetch(
        policyJson: fetched.policyJson,
        trackJson: fetched.trackJson,
        offline: fetched.offline,
        verificationError: fetched.verificationError
      )
    }
  }

  func downloadRelease(
    sha256: String,
    onProgress: any Callback<(/* downloadedBytes */ Double, /* totalBytes */ Double), Void>
  ) throws -> any Promise<Bool> {
    .async {
      guard let release = HanzioOtaBoot.store.verifiedRelease(forSha256: sha256) else {
        throw RuntimeError("Release \(sha256) was not present in the last natively verified track.")
      }
      try await Self.client().install(release, onProgress: { downloaded, total in
        onProgress.callAndForget(Double(downloaded), Double(total))
      })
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
    .async {
      _ = try Self.requireDevMenu()
      return try await Self.client().fetchDevIndex()
    }
  }

  func setDevTarget(channel: String, pinnedSha256: String) throws -> any Promise<Bool> {
    .async {
      let store = try Self.requireDevMenu()
      guard HanzioOtaStore.isValidChannel(channel) else {
        throw RuntimeError("Invalid OTA channel name: \(channel)")
      }
      let pinValue: String? = pinnedSha256.isEmpty ? nil : pinnedSha256

      if pinValue == hanzioOtaEmbeddedTarget {
        try store.applyDevChannelSwitch(channel: channel, pinnedSha256: pinValue)
        store.stageRevertToEmbedded()
      } else {
        // The phone changes channel only once the update from there is complete.
        let verified = try await Self.client().fetchTrack(channel: channel)
        let releases = HanzioOtaUpdateClient.parseReleases(from: verified.jsonObject)
        let selected = pinValue == nil ? releases.first : releases.first { $0.sha256 == pinValue }
        if let pinValue, selected == nil {
          throw RuntimeError("Pinned release \(pinValue) was not found on channel \(channel).")
        }
        func switchChannel() throws {
          try store.applyDevChannelSwitch(channel: channel, pinnedSha256: pinValue)
          store.recordVerifiedTrack(revision: verified.revision, releases: releases)
        }
        if let selected {
          try await Self.client().install(selected, onVerified: switchChannel)
        } else {
          try switchChannel()
          store.stageRevertToEmbedded()
        }
      }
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

  private static func client() -> HanzioOtaUpdateClient {
    HanzioOtaUpdateClient(store: HanzioOtaBoot.store)
  }

  private static func requireDevMenu() throws -> HanzioOtaStore {
    let store = HanzioOtaBoot.store
    guard store.config?.allowDevMenu == true else {
      throw RuntimeError("Dev menu is disabled on this build.")
    }
    return store
  }
}
