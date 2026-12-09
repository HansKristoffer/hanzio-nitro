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

    // Late markReady ignored when rollbackPending is true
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
}
