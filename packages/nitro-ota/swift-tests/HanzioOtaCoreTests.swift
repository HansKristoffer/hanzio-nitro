import Foundation
import XCTest
@testable import HanzioOtaCore

final class HanzioOtaCoreTests: XCTestCase {
  private func loadVectors() throws -> [String: Any] {
    guard let path = ProcessInfo.processInfo.environment["HANZIO_OTA_VECTORS_PATH"] else {
      throw XCTSkip("HANZIO_OTA_VECTORS_PATH not set")
    }
    let data = try Data(contentsOf: URL(fileURLWithPath: path))
    return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
  }

  private func envelopeData(from vectors: [String: Any], name: String) throws -> Data {
    let envelopes = try XCTUnwrap(vectors["envelopes"] as? [String: Any])
    let entry = try XCTUnwrap(envelopes[name])
    return try JSONSerialization.data(withJSONObject: entry)
  }

  func testCryptoVerificationVectors() throws {
    let vectors = try loadVectors()
    let fp = try XCTUnwrap(vectors["fingerprint"] as? String)
    let pubAll = try XCTUnwrap(vectors["publicKeys"] as? [String: String])
    let pubOld = try XCTUnwrap(vectors["publicKeysOldOnly"] as? [String: String])
    let pubNew = try XCTUnwrap(vectors["publicKeysNewOnly"] as? [String: String])
    let pubPreview = try XCTUnwrap(vectors["previewPublicKeys"] as? [String: String])
    let expected = try XCTUnwrap(vectors["expected"] as? [String: Any])
    let policyRev = (expected["policyRevision"] as? NSNumber)?.intValue ?? 0

    // Valid single-key policy
    let verifiedPolicy = try HanzioOtaCrypto.verifyEnvelope(
      envelopeData: try envelopeData(from: vectors, name: "validPolicySingle"),
      expectedKind: "policy",
      trustedPublicKeys: pubOld,
      expectedApp: "demo",
      expectedPlatform: "ios",
      expectedChannel: "production",
      minRevision: 1
    )
    XCTAssertEqual(verifiedPolicy.revision, policyRev)

    // Rotated dual-key track verifies on both old-only and new-only key sets
    _ = try HanzioOtaCrypto.verifyEnvelope(
      envelopeData: try envelopeData(from: vectors, name: "validTrackRotated"),
      expectedKind: "track",
      trustedPublicKeys: pubOld,
      expectedApp: "demo",
      expectedPlatform: "ios",
      expectedChannel: "production",
      expectedFingerprint: fp,
      expectedMajor: 1
    )
    _ = try HanzioOtaCrypto.verifyEnvelope(
      envelopeData: try envelopeData(from: vectors, name: "validTrackRotated"),
      expectedKind: "track",
      trustedPublicKeys: pubNew,
      expectedApp: "demo",
      expectedPlatform: "ios",
      expectedChannel: "production",
      expectedFingerprint: fp,
      expectedMajor: 1
    )

    // Preview key separation
    XCTAssertThrowsError(
      try HanzioOtaCrypto.verifyEnvelope(
        envelopeData: try envelopeData(from: vectors, name: "validPreviewTrack"),
        expectedKind: "track",
        trustedPublicKeys: pubAll,
        expectedApp: "demo",
        expectedPlatform: "ios",
        expectedChannel: "pr-102"
      )
    )
    _ = try HanzioOtaCrypto.verifyEnvelope(
      envelopeData: try envelopeData(from: vectors, name: "validPreviewTrack"),
      expectedKind: "track",
      trustedPublicKeys: pubPreview,
      expectedApp: "demo",
      expectedPlatform: "ios",
      expectedChannel: "pr-102",
      expectedFingerprint: fp,
      expectedMajor: 1
    )

    // Kind substitution rejected
    XCTAssertThrowsError(
      try HanzioOtaCrypto.verifyEnvelope(
        envelopeData: try envelopeData(from: vectors, name: "validTrackRotated"),
        expectedKind: "policy",
        trustedPublicKeys: pubAll,
        expectedApp: "demo",
        expectedPlatform: "ios"
      )
    )

    // Tampered payload, unknown key, stale revision, and major mismatch rejected
    XCTAssertThrowsError(
      try HanzioOtaCrypto.verifyEnvelope(
        envelopeData: try envelopeData(from: vectors, name: "tamperedPolicy"),
        expectedKind: "policy",
        trustedPublicKeys: pubAll,
        expectedApp: "demo",
        expectedPlatform: "ios"
      )
    )
    XCTAssertThrowsError(
      try HanzioOtaCrypto.verifyEnvelope(
        envelopeData: try envelopeData(from: vectors, name: "unknownKeyPolicy"),
        expectedKind: "policy",
        trustedPublicKeys: pubAll,
        expectedApp: "demo",
        expectedPlatform: "ios"
      )
    )
    XCTAssertThrowsError(
      try HanzioOtaCrypto.verifyEnvelope(
        envelopeData: try envelopeData(from: vectors, name: "validPolicySingle"),
        expectedKind: "policy",
        trustedPublicKeys: pubAll,
        expectedApp: "demo",
        expectedPlatform: "ios",
        minRevision: policyRev + 1
      )
    )
    XCTAssertThrowsError(
      try HanzioOtaCrypto.verifyEnvelope(
        envelopeData: try envelopeData(from: vectors, name: "validTrackRotated"),
        expectedKind: "track",
        trustedPublicKeys: pubAll,
        expectedApp: "demo",
        expectedPlatform: "ios",
        expectedMajor: 2
      )
    )

    // SHA-256 rollout vector parity
    let rolloutVectors = try XCTUnwrap(vectors["rolloutVectors"] as? [[String: Any]])
    for entry in rolloutVectors {
      let installId = try XCTUnwrap(entry["installId"] as? String)
      let sha = try XCTUnwrap(entry["sha256"] as? String)
      let expectedHex = try XCTUnwrap(entry["sha256Hex"] as? String)
      XCTAssertEqual(HanzioOtaCrypto.sha256Hex("\(installId):\(sha)"), expectedHex)
    }
  }

  func testStateMachineCrashRollbackFingerprintResetAndDevMenuGuard() throws {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("hanzio-ota-swift-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: dir) }

    let cfg1 = HanzioOtaStampedConfig(
      app: "demo",
      baseUrl: "https://ota.example.com",
      channel: "production",
      platform: "ios",
      major: 1,
      fingerprint: "fp_1",
      buildId: "sha1:t1",
      allowDevMenu: false,
      publicKeys: ["k1": "pub"]
    )

    let store1 = HanzioOtaStore(baseDirectory: dir, config: cfg1)
    let boot0 = store1.selectBundleForLaunch()
    XCTAssertNil(boot0.bundleURL)
    XCTAssertEqual(boot0.launchStatus, "embedded")

    // Dev menu refused on production build
    XCTAssertThrowsError(try store1.applyDevChannelSwitch(channel: "pr-102", pinnedSha256: nil))

    // Stage and confirm bundle 1.1
    let bytes11 = Data("bundle-1.1".utf8)
    let sha11 = HanzioOtaCrypto.sha256Hex(bytes11)
    try store1.stageDownloadedBundle(sha256: sha11, version: "1.1", expectedSize: bytes11.count, data: bytes11)
    let boot11 = store1.selectBundleForLaunch()
    XCTAssertEqual(boot11.activeSha256, sha11)
    store1.markEvaluationSucceeded()
    XCTAssertTrue(store1.recordForegroundMount())
    store1.markReady()

    // Confirmed bundle ignores reportBootError (onlyIfUnconfirmed: true)
    XCTAssertFalse(store1.triggerRollback(onlyIfUnconfirmed: true))

    // Stage broken bundle 1.2 -> dies during evaluation (evaluatingInProgress == true) -> next cold launch rolls back to 1.1 BEFORE evaluation
    let bytes12 = Data("bundle-1.2-broken".utf8)
    let sha12 = HanzioOtaCrypto.sha256Hex(bytes12)
    try store1.stageDownloadedBundle(sha256: sha12, version: "1.2", expectedSize: bytes12.count, data: bytes12)
    let boot12 = store1.selectBundleForLaunch()
    XCTAssertEqual(boot12.activeSha256, sha12)
    // Simulate process death before markEvaluationSucceeded()!
    let storeAfterCrash = HanzioOtaStore(baseDirectory: dir, config: cfg1)
    let recovered = storeAfterCrash.selectBundleForLaunch()
    XCTAssertEqual(recovered.launchStatus, "rolled_back")
    XCTAssertEqual(recovered.activeSha256, sha11)
    XCTAssertEqual(storeAfterCrash.currentSnapshot().state.rolledBackSha256, sha12)

    // Stage bundle 1.3 -> fails 2 foreground launches without markReady -> rolls back to 1.1 on 3rd launch
    let bytes13 = Data("bundle-1.3-white-screen".utf8)
    let sha13 = HanzioOtaCrypto.sha256Hex(bytes13)
    try storeAfterCrash.stageDownloadedBundle(sha256: sha13, version: "1.3", expectedSize: bytes13.count, data: bytes13)

    // Launch 1 (background push launch: does NOT call recordForegroundMount)
    _ = storeAfterCrash.selectBundleForLaunch()
    storeAfterCrash.markEvaluationSucceeded()
    // Launch 2 (foreground 1)
    _ = storeAfterCrash.selectBundleForLaunch()
    storeAfterCrash.markEvaluationSucceeded()
    storeAfterCrash.recordForegroundMount()
    // Launch 3 (foreground 2)
    _ = storeAfterCrash.selectBundleForLaunch()
    storeAfterCrash.markEvaluationSucceeded()
    storeAfterCrash.recordForegroundMount()
    // Launch 4 -> threshold 2 reached -> automatic rollback before eval!
    let bootAfterTwoFails = storeAfterCrash.selectBundleForLaunch()
    XCTAssertEqual(bootAfterTwoFails.launchStatus, "rolled_back")
    XCTAssertEqual(bootAfterTwoFails.activeSha256, sha11)

    // A staged release that was withdrawn never starts.
    let withdrawn = Data("bundle-withdrawn".utf8)
    try storeAfterCrash.stageDownloadedBundle(
      sha256: HanzioOtaCrypto.sha256Hex(withdrawn),
      version: "1.9",
      expectedSize: withdrawn.count,
      data: withdrawn
    )
    storeAfterCrash.clearStagedTarget()
    XCTAssertEqual(HanzioOtaStore(baseDirectory: dir, config: cfg1).selectBundleForLaunch().activeSha256, sha11)

    // A bundle that is still on disk is staged without a download, unless the file is damaged.
    XCTAssertTrue(try storeAfterCrash.stageExistingBundle(sha256: sha11, version: "1.1"))
    XCTAssertEqual(storeAfterCrash.currentSnapshot().state.stagedTargetSha256, sha11)
    storeAfterCrash.clearStagedTarget()
    let leftover = HanzioOtaCrypto.sha256Hex(withdrawn)
    try Data("damaged".utf8).write(to: storeAfterCrash.bundleFileURL(fingerprint: "fp_1", sha256: leftover))
    XCTAssertFalse(try storeAfterCrash.stageExistingBundle(sha256: leftover, version: "1.9"))
    XCTAssertFalse(try storeAfterCrash.stageExistingBundle(sha256: String(repeating: "0", count: 64), version: "9.9"))
    XCTAssertNil(storeAfterCrash.currentSnapshot().state.stagedTargetSha256)

    // Late markReady ignored when reloadPending is true
    let bytes14 = Data("bundle-1.4".utf8)
    let sha14 = HanzioOtaCrypto.sha256Hex(bytes14)
    try storeAfterCrash.stageDownloadedBundle(sha256: sha14, version: "1.4", expectedSize: bytes14.count, data: bytes14)
    _ = storeAfterCrash.selectBundleForLaunch()
    storeAfterCrash.markEvaluationSucceeded()
    XCTAssertTrue(storeAfterCrash.triggerRollback(onlyIfUnconfirmed: true))
    storeAfterCrash.markReady()
    XCTAssertEqual(storeAfterCrash.currentSnapshot().state.activeSha256, sha11)

    // Policy revision preserved while track revision resets on fingerprint change (1.0 -> 2.0)
    storeAfterCrash.recordVerifiedPolicy(revision: 500, minMajor: 1, storeUrl: "https://apps.apple.com/app/id1")
    storeAfterCrash.recordVerifiedTrack(revision: 999, releases: [])
    let cfg2 = HanzioOtaStampedConfig(
      app: "demo",
      baseUrl: "https://ota.example.com",
      channel: "production",
      platform: "ios",
      major: 2,
      fingerprint: "fp_2",
      buildId: "sha2:t2",
      allowDevMenu: false,
      publicKeys: ["k1": "pub"]
    )
    let store2 = HanzioOtaStore(baseDirectory: dir, config: cfg2)
    let snap2 = store2.currentSnapshot().state
    XCTAssertNil(snap2.activeSha256)
    XCTAssertEqual(snap2.lastVerifiedTrackRevision, 0)
    XCTAssertEqual(snap2.lastVerifiedPolicyRevision, 500)
    XCTAssertEqual(snap2.cachedMinMajor, 1)
  }

  func testReloadAfterRollbackClearsStatusAndConfirmedEvalDeathDoesNotBlacklist() throws {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("hanzio-ota-swift-reload-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: dir) }

    let cfg = HanzioOtaStampedConfig(
      app: "demo",
      baseUrl: "https://ota.example.com",
      channel: "staging",
      platform: "ios",
      major: 1,
      fingerprint: "fp_1",
      buildId: "sha1:t1",
      allowDevMenu: true,
      publicKeys: ["k1": "pub"],
      previewPublicKeys: ["p1": "preview-pub"]
    )

    let store = HanzioOtaStore(baseDirectory: dir, config: cfg)

    // Stage & confirm 1.1
    let b11 = Data("bundle-1.1".utf8)
    let sha11 = HanzioOtaCrypto.sha256Hex(b11)
    try store.stageDownloadedBundle(sha256: sha11, version: "1.1", expectedSize: b11.count, data: b11)
    _ = store.selectBundleForLaunch()
    store.markEvaluationSucceeded()
    store.recordForegroundMount()
    store.markReady()

    // Confirmed bundle interrupted during evaluation MUST NOT be blacklisted or rolled back!
    _ = store.selectBundleForLaunch() // sets evaluatingInProgress = true on confirmed 1.1
    let reopened = HanzioOtaStore(baseDirectory: dir, config: cfg)
    let bootConfirmed = reopened.selectBundleForLaunch()
    XCTAssertEqual(bootConfirmed.activeSha256, sha11)
    XCTAssertEqual(bootConfirmed.launchStatus, "ok")
    reopened.markEvaluationSucceeded()

    // Stage bad 1.2 -> triggerRollback -> reload into fallback sees "rolled_back"
    let b12 = Data("bundle-1.2-bad".utf8)
    let sha12 = HanzioOtaCrypto.sha256Hex(b12)
    try reopened.stageDownloadedBundle(sha256: sha12, version: "1.2", expectedSize: b12.count, data: b12)
    XCTAssertTrue(reopened.promoteStagedForReload())
    _ = reopened.selectBundleForLaunch()
    reopened.markEvaluationSucceeded()
    XCTAssertTrue(reopened.triggerRollback(onlyIfUnconfirmed: true))
    let fallbackBoot = reopened.selectBundleForLaunch()
    XCTAssertEqual(fallbackBoot.launchStatus, "rolled_back")
    XCTAssertEqual(fallbackBoot.activeSha256, sha11)
    reopened.markEvaluationSucceeded()

    // Now download healthy 1.3 and reload in the SAME process -> launchStatus MUST reset to "ok"!
    let b13 = Data("bundle-1.3-good".utf8)
    let sha13 = HanzioOtaCrypto.sha256Hex(b13)
    try reopened.stageDownloadedBundle(sha256: sha13, version: "1.3", expectedSize: b13.count, data: b13)
    XCTAssertTrue(reopened.promoteStagedForReload())
    let boot13 = reopened.selectBundleForLaunch()
    XCTAssertEqual(boot13.launchStatus, "ok")
    XCTAssertEqual(boot13.activeSha256, sha13)
    XCTAssertNil(reopened.currentSnapshot().state.rolledBackSha256)
    reopened.markEvaluationSucceeded()
    reopened.markReady()

    // Prune removed old unreferenced bundle 1.2 after 1.3 confirmed.
    XCTAssertFalse(FileManager.default.fileExists(atPath: reopened.bundleFileURL(fingerprint: "fp_1", sha256: sha12).path))

    // Size and SHA mismatch rejected.
    XCTAssertThrowsError(try reopened.stageDownloadedBundle(sha256: sha13, version: "1.3", expectedSize: 999, data: b13))
    XCTAssertThrowsError(try reopened.stageDownloadedBundle(sha256: "0000", version: "1.3", expectedSize: b13.count, data: b13))

    // Dev channel switch validates channel name, switches channel, and resetDevTarget returns cleanly to embedded.
    XCTAssertThrowsError(try reopened.applyDevChannelSwitch(channel: "../production", pinnedSha256: nil))
    try reopened.applyDevChannelSwitch(channel: "pr-102", pinnedSha256: sha13)
    XCTAssertEqual(reopened.effectiveChannel, "pr-102")
    XCTAssertTrue(reopened.resetDevTarget())
    XCTAssertTrue(reopened.promoteStagedForReload())
    let bootEmbedded = reopened.selectBundleForLaunch()
    XCTAssertEqual(bootEmbedded.launchStatus, "embedded")
    XCTAssertEqual(reopened.effectiveChannel, "staging")

    // Same fingerprint with new buildId resets OTA state cleanly.
    try reopened.stageDownloadedBundle(sha256: sha13, version: "1.3", expectedSize: b13.count, data: b13)
    let cfgNewBuild = HanzioOtaStampedConfig(
      app: "demo",
      baseUrl: "https://ota.example.com",
      channel: "staging",
      platform: "ios",
      major: 1,
      fingerprint: "fp_1",
      buildId: "sha1:t2",
      allowDevMenu: true,
      publicKeys: ["k1": "pub"]
    )
    let rebuiltStore = HanzioOtaStore(baseDirectory: dir, config: cfgNewBuild)
    XCTAssertNil(rebuiltStore.currentSnapshot().state.stagedTargetSha256)
    XCTAssertNil(rebuiltStore.currentSnapshot().state.activeSha256)

    // Corrupt state.json recovers cleanly preserving installId.
    let savedInstallId = rebuiltStore.currentSnapshot().state.installId
    try Data("{\"installId\":\"\(savedInstallId)\",\"confirmed\":\"not-a-bool\"}".utf8).write(to: rebuiltStore.stateFileURL)
    let healedStore = HanzioOtaStore(baseDirectory: dir, config: cfgNewBuild)
    XCTAssertEqual(healedStore.currentSnapshot().state.installId, savedInstallId)
    XCTAssertEqual(healedStore.selectBundleForLaunch().launchStatus, "embedded")
  }

  func testConfirmedBundleThatKeepsFailingIsRolledBackAfterFiveLaunches() throws {
    let cfg = HanzioOtaStampedConfig(
      app: "demo",
      baseUrl: "https://ota.example.com",
      channel: "production",
      platform: "ios",
      major: 1,
      fingerprint: "fp_1",
      buildId: "sha1:t1",
      allowDevMenu: false,
      publicKeys: ["k1": "pub"]
    )
    let bytes = Data("bundle-1.1".utf8)
    let sha = HanzioOtaCrypto.sha256Hex(bytes)

    // Each new store is a new process. A failing launch ends without markReady.
    let failures: [(HanzioOtaStore) -> Void] = [
      { _ in /* dies while the bundle starts */ },
      { store in
        store.markEvaluationSucceeded()
        XCTAssertFalse(store.recordForegroundMount())
      },
    ]

    for fail in failures {
      let dir = FileManager.default.temporaryDirectory.appendingPathComponent("hanzio-ota-swift-loop-\(UUID().uuidString)")
      defer { try? FileManager.default.removeItem(at: dir) }

      let first = HanzioOtaStore(baseDirectory: dir, config: cfg)
      try first.stageDownloadedBundle(sha256: sha, version: "1.1", expectedSize: bytes.count, data: bytes)
      _ = first.selectBundleForLaunch()
      first.markEvaluationSucceeded()
      first.recordForegroundMount()
      first.markReady()

      func launch() -> HanzioOtaStore {
        let store = HanzioOtaStore(baseDirectory: dir, config: cfg)
        XCTAssertEqual(store.selectBundleForLaunch().activeSha256, sha)
        return store
      }

      // Four bad launches in a row are fine if the next one works.
      for _ in 0..<4 { fail(launch()) }
      let healthy = launch()
      healthy.markEvaluationSucceeded()
      healthy.recordForegroundMount()
      healthy.markReady()

      // So are launches where the user leaves before the app calls markReady.
      for _ in 0..<10 {
        let store = launch()
        store.markEvaluationSucceeded()
        store.recordForegroundMount()
        store.markLeftForeground()
      }

      for _ in 0..<5 { fail(launch()) }
      let recovered = HanzioOtaStore(baseDirectory: dir, config: cfg)
      let selection = recovered.selectBundleForLaunch()
      XCTAssertNil(selection.bundleURL)
      XCTAssertEqual(selection.launchStatus, "rolled_back")
      XCTAssertEqual(recovered.currentSnapshot().state.blacklistedSha256s, [sha])
    }
  }

  func testPrewarmedLaunchDoesNotCountAsACrash() throws {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("hanzio-ota-swift-prewarm-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: dir) }
    let cfg = HanzioOtaStampedConfig(
      app: "demo",
      baseUrl: "https://ota.example.com",
      channel: "production",
      platform: "ios",
      major: 1,
      fingerprint: "fp_1",
      buildId: "sha1:t1",
      allowDevMenu: false,
      publicKeys: ["k1": "pub"]
    )
    let bytes = Data("bundle-1.1".utf8)
    let sha = HanzioOtaCrypto.sha256Hex(bytes)
    let store = HanzioOtaStore(baseDirectory: dir, config: cfg)
    try store.stageDownloadedBundle(sha256: sha, version: "1.1", expectedSize: bytes.count, data: bytes)

    // iOS starts the app ahead of time and kills it before the bundle has finished starting.
    XCTAssertEqual(store.selectBundleForLaunch(detectsCrashes: false).activeSha256, sha)
    let opened = HanzioOtaStore(baseDirectory: dir, config: cfg)
    XCTAssertEqual(opened.selectBundleForLaunch().activeSha256, sha)
  }

  func testUpdateWaitsUntilThePhoneCanSaveThatItStarted() throws {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("hanzio-ota-swift-full-\(UUID().uuidString)")
    let cfg = HanzioOtaStampedConfig(
      app: "demo",
      baseUrl: "https://ota.example.com",
      channel: "production",
      platform: "ios",
      major: 1,
      fingerprint: "fp_1",
      buildId: "sha1:t1",
      allowDevMenu: false,
      publicKeys: ["k1": "pub"]
    )
    func newProcess() -> HanzioOtaStore { HanzioOtaStore(baseDirectory: dir, config: cfg) }
    func bundle(_ version: String) -> Data { Data("bundle-\(version)".utf8) }
    func sha(_ version: String) -> String { HanzioOtaCrypto.sha256Hex(bundle(version)) }
    func stage(_ version: String, in store: HanzioOtaStore) throws {
      let data = bundle(version)
      try store.stageDownloadedBundle(sha256: sha(version), version: version, expectedSize: data.count, data: data)
    }
    // Each launch is a new process that dies while its bundle starts.
    func launches() -> [String?] { (0..<3).map { _ in newProcess().selectBundleForLaunch().activeSha256 } }
    // Nothing can be written to a read-only folder, just like on a phone without free space.
    func phoneIsFull(_ full: Bool) throws {
      try FileManager.default.setAttributes([.posixPermissions: full ? 0o555 : 0o755], ofItemAtPath: dir.path)
    }
    defer {
      try? phoneIsFull(false)
      try? FileManager.default.removeItem(at: dir)
    }

    // A new update never starts, because nobody would remember that it crashed.
    try stage("1.1", in: newProcess())
    try phoneIsFull(true)
    XCTAssertEqual(launches(), [nil, nil, nil])

    // The app's own bundle runs, and that it works says nothing about the update.
    let full = newProcess()
    XCTAssertEqual(full.selectBundleForLaunch().launchStatus, "embedded")
    full.markReady()
    XCTAssertNil(full.currentSnapshot().state.lastKnownGoodSha256)

    // With free space it starts, and gets rolled back after its first crash as usual.
    try phoneIsFull(false)
    XCTAssertEqual(launches(), [sha("1.1"), nil, nil])

    // An update that has worked before keeps running, and the next one waits.
    let working = newProcess()
    try stage("1.2", in: working)
    _ = working.selectBundleForLaunch()
    working.markReady()
    try stage("1.3", in: working)
    try phoneIsFull(true)
    XCTAssertEqual(launches(), [sha("1.2"), sha("1.2"), sha("1.2")])
    let stillFull = newProcess()
    _ = stillFull.selectBundleForLaunch()
    stillFull.markReady()

    // A download that can't be saved fails, instead of being offered as ready to start.
    XCTAssertThrowsError(try stage("1.4", in: working))
    XCTAssertThrowsError(try working.stageExistingBundle(sha256: sha("1.3"), version: "1.3"))
    XCTAssertNil(working.currentSnapshot().state.stagedTargetSha256)
    try phoneIsFull(false)
    XCTAssertEqual(launches().first, sha("1.3"))
  }

  func testFailedUpdateDoesNotBringBackAWithdrawnOne() throws {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("hanzio-ota-swift-withdrawn-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: dir) }
    let cfg = HanzioOtaStampedConfig(
      app: "demo",
      baseUrl: "https://ota.example.com",
      channel: "production",
      platform: "ios",
      major: 1,
      fingerprint: "fp_1",
      buildId: "sha1:t1",
      allowDevMenu: false,
      publicKeys: ["k1": "pub"]
    )
    let store = HanzioOtaStore(baseDirectory: dir, config: cfg)
    func start(_ version: String) throws {
      let data = Data("bundle-\(version)".utf8)
      try store.stageDownloadedBundle(
        sha256: HanzioOtaCrypto.sha256Hex(data),
        version: version,
        expectedSize: data.count,
        data: data
      )
      _ = store.selectBundleForLaunch()
    }

    try start("1.1")
    store.markReady()
    store.stageRevertToEmbedded()
    XCTAssertNil(store.selectBundleForLaunch().bundleURL)

    try start("1.2")
    XCTAssertTrue(store.triggerRollback(onlyIfUnconfirmed: true))
    XCTAssertNil(store.selectBundleForLaunch().bundleURL)
  }

  func testOldVersionSaysNothingAboutTheOneThatWaitsForAReload() throws {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("hanzio-ota-swift-reload-wait-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: dir) }
    let cfg = HanzioOtaStampedConfig(
      app: "demo",
      baseUrl: "https://ota.example.com",
      channel: "production",
      platform: "ios",
      major: 1,
      fingerprint: "fp_1",
      buildId: "sha1:t1",
      allowDevMenu: false,
      publicKeys: ["k1": "pub"]
    )
    let store = HanzioOtaStore(baseDirectory: dir, config: cfg)
    func stage(_ version: String) throws -> String {
      let data = Data("bundle-\(version)".utf8)
      let sha = HanzioOtaCrypto.sha256Hex(data)
      try store.stageDownloadedBundle(sha256: sha, version: version, expectedSize: data.count, data: data)
      return sha
    }
    let old = try stage("1.1")
    _ = store.selectBundleForLaunch()
    store.markReady()

    // 1.1 asks for the reload, and then fails and gets ready before that happens.
    let next = try stage("1.2")
    XCTAssertTrue(store.promoteStagedForReload())
    XCTAssertFalse(store.triggerRollback(onlyIfUnconfirmed: true))
    XCTAssertFalse(store.recordForegroundMount())
    store.markReady()

    // 1.2 still has to prove itself, and 1.1 is still there to go back to.
    XCTAssertEqual(store.selectBundleForLaunch().activeSha256, next)
    XCTAssertTrue(store.recordForegroundMount())
    XCTAssertTrue(store.triggerRollback(onlyIfUnconfirmed: true))
    XCTAssertEqual(store.selectBundleForLaunch().activeSha256, old)
  }

  func testReadsTheConfigThatStampWrites() throws {
    func config(_ extra: String) throws -> HanzioOtaStampedConfig {
      let json = """
        {"schema":1,"app":"demo","baseUrl":"https://ota.example.com","channel":"production",
        "platform":"ios","major":1,"fingerprint":"fp_1","buildId":"sha1:t1",\(extra)
        "allowDevMenu":false,"publicKeys":{"k1":"pub"},"bootWatchdogMs":10000}
        """
      return try JSONDecoder().decode(HanzioOtaStampedConfig.self, from: Data(json.utf8))
    }
    XCTAssertEqual(try config("\"includedRelease\":\"abc\",").includedRelease, "abc")
    XCTAssertEqual(try config("\"embeddedAssets\":[\"logo\"],").embeddedAssets, ["logo"])

    // The first build of a major has nothing to include.
    let first = try config("")
    XCTAssertEqual(first.fingerprint, "fp_1")
    XCTAssertNil(first.includedRelease)
  }

  func testPersistsRolledBackReasonAndResolvesAndPrunesOtaAssets() throws {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("ota-assets-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: dir) }
    let cfg = HanzioOtaStampedConfig(
      app: "demo",
      baseUrl: "https://ota.example.com",
      channel: "production",
      platform: "ios",
      major: 1,
      fingerprint: "fp_1",
      buildId: "sha1:t1",
      allowDevMenu: false,
      publicKeys: ["k1": "pub"]
    )
    let store = HanzioOtaStore(baseDirectory: dir, config: cfg)

    let png1x = Data("png-1x".utf8)
    let png2x = Data("png-2x".utf8)
    let font = Data("ttf-font".utf8)
    let sha1x = HanzioOtaCrypto.sha256Hex(png1x)
    let sha2x = HanzioOtaCrypto.sha256Hex(png2x)
    let shaFont = HanzioOtaCrypto.sha256Hex(font)
    try store.saveDownloadedAsset(sha256: sha1x, expectedSize: png1x.count, data: png1x)
    try store.saveDownloadedAsset(sha256: sha2x, expectedSize: png2x.count, data: png2x)
    try store.saveDownloadedAsset(sha256: shaFont, expectedSize: font.count, data: font)

    let assets = [
      HanzioOtaVerifiedAssetRecord(kind: "image", name: "nitro_image_hero", scale: 1, sha256: sha1x, size: png1x.count, url: "https://ota.example.com/a1"),
      HanzioOtaVerifiedAssetRecord(kind: "image", name: "nitro_image_hero", scale: 2, sha256: sha2x, size: png2x.count, url: "https://ota.example.com/a2"),
      HanzioOtaVerifiedAssetRecord(kind: "font", name: "nitro_font_inter", sha256: shaFont, size: font.count, url: "https://ota.example.com/f1"),
    ]

    let bundle1 = Data("bundle-1.1".utf8)
    let shaB1 = HanzioOtaCrypto.sha256Hex(bundle1)
    try store.stageDownloadedBundle(
      sha256: shaB1, version: "1.1", expectedSize: bundle1.count, data: bundle1, assets: assets)
    XCTAssertEqual(store.selectBundleForLaunch().activeSha256, shaB1)

    // Scale selection prefers greatest scale <= displayScale (3 -> 2, 2 -> 2, 1 -> 1).
    let index = try XCTUnwrap(store.assetIndex(forBundleSha256: shaB1))
    XCTAssertTrue(index.hasImage(named: "nitro_image_hero"))
    XCTAssertEqual(index.resolveImage(named: "nitro_image_hero", displayScale: 3)?.scale, 2)
    XCTAssertEqual(index.resolveImage(named: "nitro_image_hero", displayScale: 2)?.scale, 2)
    XCTAssertEqual(index.resolveImage(named: "nitro_image_hero", displayScale: 1)?.scale, 1)
    XCTAssertEqual(index.resolveFont(named: "nitro_font_inter"), store.assetFileURL(sha256: shaFont))

    // Re-staging from cache succeeds when all assets exist on disk.
    XCTAssertTrue(try store.stageExistingBundle(sha256: shaB1, version: "1.1", requiredAssets: assets))
    store.clearStagedTarget()

    // Rollback records reason and survives reload from disk.
    XCTAssertTrue(store.triggerRollback(onlyIfUnconfirmed: true, reason: "  Render exploded  "))
    // Two days later, when nobody waits for these files anymore.
    let later = { Int64(Date().timeIntervalSince1970 * 1000) + 2 * 24 * 60 * 60 * 1000 }
    let reopened = HanzioOtaStore(baseDirectory: dir, config: cfg, now: later)
    XCTAssertEqual(reopened.currentSnapshot().state.rolledBackReason, "Render exploded")

    // Confirming a newer release with no assets prunes old unreferenced assets.
    let bundle2 = Data("bundle-1.2".utf8)
    let shaB2 = HanzioOtaCrypto.sha256Hex(bundle2)
    try reopened.stageDownloadedBundle(sha256: shaB2, version: "1.2", expectedSize: bundle2.count, data: bundle2)
    _ = reopened.selectBundleForLaunch()
    reopened.markReady()
    XCTAssertNil(reopened.currentSnapshot().state.rolledBackReason)
    XCTAssertFalse(FileManager.default.fileExists(atPath: reopened.assetFileURL(sha256: sha1x).path))
    XCTAssertFalse(FileManager.default.fileExists(atPath: reopened.assetFileURL(sha256: shaFont).path))
  }
}
