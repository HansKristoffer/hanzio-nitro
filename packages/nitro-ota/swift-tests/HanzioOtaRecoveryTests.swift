import CryptoKit
import Foundation
import XCTest
@testable import HanzioOtaCore

/// Downloads, patches and the check after a crash. `HanzioOtaRecoveryTest.kt` has the same tests.
final class HanzioOtaRecoveryTests: XCTestCase {
  private final class Server: @unchecked Sendable {
    private let lock = NSLock()
    private var files: [String: Data] = [:]
    private var log: [String] = []

    subscript(url: String) -> Data? {
      get { lock.withLock { files[url] } }
      set { lock.withLock { files[url] = newValue } }
    }

    var requests: [String] {
      get { lock.withLock { log } }
      set { lock.withLock { log = newValue } }
    }

    func get(_ url: URL, _ onBytes: (Int) -> Void) -> (status: Int, body: Data) {
      let body = lock.withLock {
        log.append(url.lastPathComponent)
        return files[url.absoluteString]
      }
      if let body { onBytes(body.count) }
      return (body == nil ? 404 : 200, body ?? Data())
    }
  }

  private final class Recorded<Value>: @unchecked Sendable {
    var values: [Value] = []
  }

  private let dir = FileManager.default.temporaryDirectory.appendingPathComponent("hanzio-ota-recovery-\(UUID().uuidString)")
  private let key = P256.Signing.PrivateKey()
  private let server = Server()
  private var time: Int64 = 1_000_000

  override func tearDown() {
    try? FileManager.default.removeItem(at: dir)
  }

  private func open() -> HanzioOtaStore {
    let config = HanzioOtaStampedConfig(
      app: "demo",
      baseUrl: "https://ota.example.com",
      channel: "production",
      platform: "ios",
      major: 1,
      fingerprint: "fp_1",
      buildId: "sha1:t1",
      allowDevMenu: false,
      publicKeys: ["k1": key.publicKey.derRepresentation.base64EncodedString()]
    )
    return HanzioOtaStore(baseDirectory: dir, config: config, now: { self.time })
  }

  private func client(_ store: HanzioOtaStore) -> HanzioOtaUpdateClient {
    let server = server
    return HanzioOtaUpdateClient(store: store) { url, _, onBytes in server.get(url, onBytes) }
  }

  private func serve(_ name: String, _ data: Data) -> String {
    let url = "https://cdn.example.com/\(name)"
    server[url] = data
    return url
  }

  private func release(
    _ version: String,
    data: Data? = nil,
    assets: [HanzioOtaVerifiedAssetRecord] = [],
    patches: [HanzioOtaPatchRecord] = []
  ) -> HanzioOtaVerifiedReleaseRecord {
    let data = data ?? Data("bundle-\(version)".utf8)
    return HanzioOtaVerifiedReleaseRecord(
      sha256: HanzioOtaCrypto.sha256Hex(data),
      version: version,
      size: data.count,
      url: serve("\(version).hbc", data),
      assets: assets,
      patches: patches
    )
  }

  private func image(_ name: String) -> HanzioOtaVerifiedAssetRecord {
    let data = Data("image-\(name)".utf8)
    return HanzioOtaVerifiedAssetRecord(
      kind: "image", name: name, scale: 1, sha256: HanzioOtaCrypto.sha256Hex(data), size: data.count,
      url: serve("\(name).png", data))
  }

  private func publishTrack(_ revision: Int, _ releases: HanzioOtaVerifiedReleaseRecord...) throws {
    let list: [[String: Any]] = releases.enumerated().map { index, it in
      [
        "version": it.version, "minor": releases.count - index, "gitSha": it.version,
        "sha256": it.sha256, "size": it.size, "url": it.url,
      ]
    }
    let payload = try JSONSerialization.data(withJSONObject: [
      "schema": 1, "kind": "track", "app": "demo", "platform": "ios", "channel": "production",
      "fingerprint": "fp_1", "major": 1, "lastMinor": releases.count, "revision": revision, "releases": list,
    ] as [String: Any])
    let signature = try key.signature(for: payload).derRepresentation.base64EncodedString()
    server["https://ota.example.com/demo/ios/production/tracks/fp_1.json"] = try JSONSerialization.data(withJSONObject: [
      "payload": payload.base64EncodedString(),
      "signatures": [["keyId": "k1", "signature": signature]],
    ] as [String: Any])
  }

  /// Starts the app the way the host does.
  @discardableResult
  private func launch(_ store: HanzioOtaStore) -> HanzioOtaLaunchSelection {
    store.openSession()
    let selection = store.selectBundleForLaunch()
    store.markEvaluationSucceeded()
    store.recordForegroundMount()
    return selection
  }

  private func installAndConfirm(_ release: HanzioOtaVerifiedReleaseRecord) async throws {
    let store = open()
    try await client(store).install(release)
    launch(store)
    store.markReady()
    store.endSession()
  }

  private func parityCases(_ name: String) throws -> [[String: Any]] {
    guard let path = ProcessInfo.processInfo.environment["HANZIO_OTA_VECTORS_PATH"] else {
      throw XCTSkip("HANZIO_OTA_VECTORS_PATH not set")
    }
    let url = URL(fileURLWithPath: path).deletingLastPathComponent().appendingPathComponent("parity.json")
    let root = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
    return try XCTUnwrap(root[name] as? [[String: Any]])
  }

  private func bytes(_ patchCase: [String: Any], _ key: String) throws -> Data {
    try XCTUnwrap(Data(base64Encoded: try XCTUnwrap(patchCase[key] as? String)))
  }

  private func assertThrows(_ work: () async throws -> Void, line: UInt = #line) async -> (any Error)? {
    do {
      try await work()
      XCTFail("Expected an error", line: line)
      return nil
    } catch {
      return error
    }
  }

  func testChoosesTheSameUpdateAsTypeScript() throws {
    for entry in try parityCases("selection") {
      let action = HanzioOtaSelection.select(
        HanzioOtaSelection.Input(
          major: try XCTUnwrap(entry["major"] as? Int),
          minMajor: try XCTUnwrap(entry["minMajor"] as? Int),
          activeSha256: entry["activeSha256"] as? String,
          pinnedSha256: entry["pinnedSha256"] as? String,
          allowDevMenu: try XCTUnwrap(entry["allowDevMenu"] as? Bool),
          installId: try XCTUnwrap(entry["installId"] as? String),
          blockedSha256s: Set(try XCTUnwrap(entry["blocked"] as? [String])),
          includedRelease: entry["includedRelease"] as? String
        ),
        track: entry["track"] as? [String: Any]
      )
      let actual =
        switch action {
        case .none: "none"
        case .revertToEmbedded: "revert"
        case .install(let sha256): sha256
        }
      XCTAssertEqual(actual, entry["expected"] as? String, entry["name"] as? String ?? "")
    }
  }

  func testAppliesPatchesMadeByNitroUI() throws {
    for entry in try parityCases("patches") {
      let (old, patch, target) = (try bytes(entry, "old"), try bytes(entry, "patch"), try bytes(entry, "target"))
      let name = entry["name"] as? String ?? ""
      XCTAssertEqual(try HanzioOtaPatch.apply(old: old, patch: patch, expectedSize: target.count), target, name)
      XCTAssertThrowsError(try HanzioOtaPatch.apply(old: old, patch: patch, expectedSize: target.count - 1))
      XCTAssertThrowsError(try HanzioOtaPatch.apply(old: old, patch: patch.dropLast(5), expectedSize: target.count))
      XCTAssertThrowsError(try HanzioOtaPatch.apply(old: old, patch: patch.prefix(20), expectedSize: target.count))
    }
  }

  func testRunningVersionKeepsTheImagesOfADownload() async throws {
    try await installAndConfirm(release("1.1"))
    let store = open()
    launch(store)
    let next = release("1.2", assets: [image("logo")])
    // `markReady` cleans up right after the image arrived, and again before the bundle does.
    let server = server
    let client = HanzioOtaUpdateClient(store: store) { url, _, onBytes in
      if url.absoluteString == next.url { store.markReady() }
      return server.get(url, onBytes)
    }
    try await client.install(next)
    let started = open()
    XCTAssertEqual(started.selectBundleForLaunch().activeSha256, next.sha256)
    XCTAssertEqual(started.assetIndex(forBundleSha256: next.sha256)?.hasImage(named: "logo"), true)
  }

  func testNeverStagesAnUpdateWithMissingImages() throws {
    let store = open()
    let data = Data("bundle-1.1".utf8)
    XCTAssertThrowsError(
      try store.stageDownloadedBundle(
        sha256: HanzioOtaCrypto.sha256Hex(data), version: "1.1", expectedSize: data.count, data: data,
        assets: [image("logo")]))
    XCTAssertNil(store.currentSnapshot().state.stagedTargetSha256)
  }

  func testDownloadsAPatchAndFallsBackToTheWholeBundle() async throws {
    let entry = try XCTUnwrap(parityCases("patches").first)
    let patch = try bytes(entry, "patch")
    let target = try bytes(entry, "target")
    let old = release("1.1", data: try bytes(entry, "old"))
    func next(from: String) -> HanzioOtaVerifiedReleaseRecord {
      let record = HanzioOtaPatchRecord(
        fromSha256: from, sha256: HanzioOtaCrypto.sha256Hex(patch), size: patch.count, url: serve("1.2.patch", patch))
      return release("1.2", data: target, patches: [record])
    }
    try await installAndConfirm(old)

    // Another version than the one the patch is for.
    let store = open()
    try await client(store).install(next(from: String(repeating: "f", count: 64)))
    XCTAssertEqual(store.currentSnapshot().state.lastInstall?.method, "full")

    let updated = next(from: old.sha256)
    let file = store.bundleFileURL(fingerprint: "fp_1", sha256: updated.sha256)
    try FileManager.default.removeItem(at: file)
    server.requests = []
    let progress = Recorded<[Int64]>()
    try await client(store).install(updated, onProgress: { done, total in progress.values.append([done, total]) })
    XCTAssertEqual(server.requests, ["1.2.patch"])
    XCTAssertEqual(progress.values.last, [Int64(patch.count), Int64(patch.count)])
    XCTAssertEqual(store.currentSnapshot().state.lastInstall?.method, "patch")
    XCTAssertEqual(try Data(contentsOf: file), target)

    try FileManager.default.removeItem(at: file)
    server[updated.patches[0].url] = Data(count: patch.count)
    try await client(store).install(updated)
    XCTAssertEqual(store.currentSnapshot().state.lastInstall?.method, "full")
    XCTAssertEqual(store.currentSnapshot().state.stagedTargetSha256, updated.sha256)
    XCTAssertEqual(store.blockedSha256s(), [])
  }

  func testSkipsAWrongDownloadForADay() async throws {
    let store = open()
    let release = self.release("1.1")
    server[release.url] = Data("something else".utf8)
    let wrong = await assertThrows { try await self.client(store).install(release) }
    XCTAssertTrue(wrong is HanzioOtaIntegrityError)
    XCTAssertEqual(open().blockedSha256s(), [release.sha256])
    let report = try XCTUnwrap(open().currentSnapshot().state.lastInstall)
    XCTAssertEqual(report.outcome, "failed")
    XCTAssertNotNil(report.error)

    time += 24 * 60 * 60 * 1000
    XCTAssertEqual(store.blockedSha256s(), [])

    // A server or connection that fails says nothing about the file.
    server[release.url] = nil
    _ = await assertThrows { try await self.client(store).install(release) }
    let offline = HanzioOtaUpdateClient(store: store) { _, _, _ in throw URLError(.notConnectedToInternet) }
    _ = await assertThrows { try await offline.install(release) }
    XCTAssertEqual(store.blockedSha256s(), [])
  }

  func testInstallsAFixAfterACrash() async throws {
    let broken = release("1.1")
    let fix = release("1.2")
    try await installAndConfirm(broken)
    XCTAssertEqual(open().crashesToRecoverFrom, 0)

    // Dies soon after `markReady`, which is too late for a rollback.
    let crashing = open()
    launch(crashing)
    crashing.markReady()
    let store = open()
    XCTAssertEqual(store.crashesToRecoverFrom, 1)
    try publishTrack(1, broken)
    try await client(store).recover()
    XCTAssertNil(store.currentSnapshot().state.stagedTargetSha256)

    try publishTrack(2, fix, broken)
    try await client(store).recover()
    XCTAssertEqual(store.currentSnapshot().state.lastInstall?.afterCrash, true)
    XCTAssertEqual(launch(store).activeSha256, fix.sha256)
    XCTAssertEqual(store.crashesToRecoverFrom, 0)
  }

  func testCountsOnlyCrashesThatNeedAFix() async throws {
    // The store build itself.
    for _ in 0..<3 { launch(open()) }
    let store = open()
    XCTAssertEqual(store.crashesToRecoverFrom, 3)
    launch(store)
    store.markLeftForeground()
    XCTAssertEqual(open().crashesToRecoverFrom, 0)

    // Without a screen, for example when iOS starts an app ahead of time.
    _ = open().selectBundleForLaunch()
    XCTAssertEqual(open().crashesToRecoverFrom, 0)

    // A new update that crashes is rolled back instead.
    try await client(store).install(release("1.1"))
    let crashing = open()
    crashing.openSession()
    _ = crashing.selectBundleForLaunch()
    let restarted = open()
    XCTAssertEqual(restarted.crashesToRecoverFrom, 0)
    XCTAssertEqual(restarted.selectBundleForLaunch().launchStatus, "rolled_back")
  }

  func testAnErrorInTheBackgroundIsNotHeldAgainstAnUpdate() async throws {
    let next = release("1.1")
    let store = open()
    try await client(store).install(next)
    _ = store.selectBundleForLaunch()
    XCTAssertTrue(store.holdForReload())
    store.markReady()
    XCTAssertFalse(store.currentSnapshot().state.confirmed)
    XCTAssertEqual(store.selectBundleForLaunch().activeSha256, next.sha256)

    // One more chance is enough, and a version that proved itself stays.
    XCTAssertFalse(store.holdForReload())
    XCTAssertTrue(store.triggerRollback(onlyIfUnconfirmed: true))
    try await installAndConfirm(release("1.2"))
    let confirmed = open()
    _ = confirmed.selectBundleForLaunch()
    XCTAssertFalse(confirmed.holdForReload())
  }
}
