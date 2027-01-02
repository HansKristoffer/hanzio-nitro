package com.margelo.nitro.hanzio.ota.core

import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFails
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.json.JSONArray
import org.json.JSONObject

/** Downloads, patches and the check after a crash. `HanzioOtaRecoveryTests.swift` has the same tests. */
class HanzioOtaRecoveryTest {
  private val dir = Files.createTempDirectory("hanzio-ota-recovery-").toFile()
  private val parity = JSONObject(
    File(File(System.getenv("HANZIO_OTA_VECTORS_PATH") ?: "../test/vectors.json").absoluteFile.parentFile, "parity.json").readText(),
  )
  private val keys = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
  private val cfg = HanzioOtaStampedConfig(
    app = "demo",
    baseUrl = "https://ota.example.com",
    channel = "production",
    platform = "android",
    major = 1,
    fingerprint = "fp_1",
    buildId = "sha1:t1",
    allowDevMenu = false,
    publicKeys = mapOf("k1" to Base64.getEncoder().encodeToString(keys.public.encoded)),
  )
  @Volatile private var time = 1_000_000L
  private val files = ConcurrentHashMap<String, ByteArray>()
  private val requests = Collections.synchronizedList(mutableListOf<String>())
  private val fetch = HanzioOtaFetch { url, _, onBytes ->
    requests.add(url.substringAfterLast('/'))
    val body = files[url]
    if (body != null) onBytes(body.size)
    HanzioOtaResponse(if (body == null) 404 else 200, body)
  }

  @AfterTest fun cleanUp() {
    dir.deleteRecursively()
  }

  private fun open() = HanzioOtaStore(dir, cfg, now = { time })
  private fun sha(data: ByteArray) = HanzioOtaCrypto.sha256Hex(data)
  private fun serve(folder: String, data: ByteArray): String =
    "https://ota.example.com/demo/android/production/$folder/${sha(data)}.bin".also { files[it] = data }

  private fun release(
    version: String,
    data: ByteArray = "bundle-$version".toByteArray(),
    assets: List<HanzioOtaVerifiedAssetRecord> = emptyList(),
    patches: List<HanzioOtaPatchRecord> = emptyList(),
  ) = HanzioOtaVerifiedReleaseRecord(sha(data), version, data.size, serve("bundles", data), assets, patches)

  private fun image(name: String): HanzioOtaVerifiedAssetRecord {
    val data = "image-$name".toByteArray()
    return HanzioOtaVerifiedAssetRecord("image", name, 1, sha(data), data.size, serve("assets", data))
  }

  private fun publishTrack(revision: Int, vararg releases: HanzioOtaVerifiedReleaseRecord) {
    val list = releases.mapIndexed { index, it ->
      JSONObject(mapOf("version" to it.version, "minor" to releases.size - index, "gitSha" to it.version,
        "sha256" to it.sha256, "size" to it.size))
    }
    val payload = JSONObject(mapOf("schema" to 1, "kind" to "track", "app" to "demo", "platform" to "android",
      "channel" to "production", "fingerprint" to "fp_1", "major" to 1, "lastMinor" to releases.size,
      "revision" to revision, "releases" to JSONArray(list))).toString().toByteArray()
    val signature = Signature.getInstance("SHA256withECDSA").apply { initSign(keys.private); update(payload) }.sign()
    val base64 = Base64.getEncoder()
    files["https://ota.example.com/demo/android/production/tracks/fp_1.json"] = JSONObject(mapOf(
      "payload" to base64.encodeToString(payload),
      "signatures" to JSONArray(listOf(mapOf("keyId" to "k1", "signature" to base64.encodeToString(signature)))),
    )).toString().toByteArray()
  }

  private companion object {
    const val DAY = 24 * 60 * 60 * 1000L
  }

  /** Starts the app the way the host does. */
  private fun launch(store: HanzioOtaStore) = store.selectBundleForLaunch(opensSession = true).also {
    store.markEvaluationSucceeded()
    store.recordForegroundMount()
  }

  private fun waitFor(condition: () -> Boolean) {
    val until = System.nanoTime() + 5_000_000_000L
    while (!condition()) {
      check(System.nanoTime() < until) { "It never happened" }
      Thread.sleep(5)
    }
  }

  private fun installAndConfirm(release: HanzioOtaVerifiedReleaseRecord) {
    val store = open()
    HanzioOtaUpdateClient(store, fetch).install(release)
    launch(store)
    store.markReady()
    store.endSession()
  }

  @Test fun choosesTheSameUpdateAsTypeScript() {
    for (case in parity.getJSONArray("selection").map { it as JSONObject }) {
      fun text(key: String) = if (case.isNull(key)) null else case.getString(key)
      val action = HanzioOtaSelection.select(
        HanzioOtaSelection.Input(
          major = case.getInt("major"),
          minMajor = case.getInt("minMajor"),
          activeSha256 = text("activeSha256"),
          pinnedSha256 = text("pinnedSha256"),
          allowDevMenu = case.getBoolean("allowDevMenu"),
          installId = case.getString("installId"),
          blockedSha256s = case.getJSONArray("blocked").map { it as String }.toSet(),
          includedRelease = text("includedRelease"),
        ),
        case.optJSONObject("track"),
      )
      val actual = when (action) {
        HanzioOtaAction.None -> "none"
        HanzioOtaAction.RevertToEmbedded -> "revert"
        is HanzioOtaAction.Install -> action.sha256
      }
      assertEquals(case.getString("expected"), actual, case.getString("name"))
    }
  }

  @Test fun appliesPatchesMadeByNitroUI() {
    for (case in parity.getJSONArray("patches").map { it as JSONObject }) {
      fun bytes(key: String) = Base64.getDecoder().decode(case.getString(key))
      val patch = bytes("patch")
      val target = bytes("target")
      assertContentEquals(target, HanzioOtaPatch.apply(bytes("old"), patch, target.size), case.getString("name"))
      assertFails { HanzioOtaPatch.apply(bytes("old"), patch, target.size - 1) }
      assertFails { HanzioOtaPatch.apply(bytes("old"), patch.copyOf(patch.size - 5), target.size) }
      assertFails { HanzioOtaPatch.apply(bytes("old"), patch.copyOf(20), target.size) }
    }
  }

  @Test fun runningVersionKeepsTheImagesOfADownload() {
    installAndConfirm(release("1.1"))
    val store = open()
    launch(store)
    val next = release("1.2", assets = listOf(image("logo")))
    // `markReady` cleans up after the image arrived and before the bundle does.
    val client = HanzioOtaUpdateClient(store) { url, timeout, onBytes ->
      if (url == next.url) {
        waitFor { store.assetFile(next.assets[0].sha256).exists() }
        time = System.currentTimeMillis() + 2 * DAY
        store.markReady()
      }
      fetch.get(url, timeout, onBytes)
    }
    client.install(next)
    val started = open()
    assertEquals(next.sha256, started.selectBundleForLaunch().activeSha256)
    assertTrue(started.assetIndex(next.sha256)!!.hasImage("logo"))
  }

  @Test fun neverStagesAnUpdateWithMissingImages() {
    val store = open()
    val bytes = "bundle-1.1".toByteArray()
    assertFailsWith<IllegalStateException> {
      store.stageDownloadedBundle(sha(bytes), "1.1", bytes.size, bytes, listOf(image("logo")))
    }
    assertNull(store.currentSnapshot().state.stagedTargetSha256)
  }

  @Test fun downloadsAPatchAndFallsBackToTheWholeBundle() {
    val case = parity.getJSONArray("patches").getJSONObject(0)
    fun bytes(key: String) = Base64.getDecoder().decode(case.getString(key))
    val old = release("1.1", bytes("old"))
    val patch = bytes("patch")
    fun next(from: String) = release(
      "1.2", bytes("target"),
      patches = listOf(HanzioOtaPatchRecord(from, sha(patch), patch.size, serve("patches", patch))),
    )
    installAndConfirm(old)

    // Another version than the one the patch is for.
    val store = open()
    HanzioOtaUpdateClient(store, fetch).install(next("f".repeat(64)))
    assertEquals("full", store.currentSnapshot().state.lastInstall?.method)

    val release = next(old.sha256)
    store.bundleFile("fp_1", release.sha256).delete()
    requests.clear()
    val progress = mutableListOf<Pair<Long, Long>>()
    HanzioOtaUpdateClient(store, fetch).install(release, onProgress = { done, total -> progress.add(done to total) })
    assertEquals(listOf("${sha(patch)}.bin"), requests.toList())
    assertEquals(patch.size.toLong() to patch.size.toLong(), progress.last())
    assertEquals("patch", store.currentSnapshot().state.lastInstall?.method)
    assertContentEquals(bytes("target"), store.bundleFile("fp_1", release.sha256).readBytes())

    store.bundleFile("fp_1", release.sha256).delete()
    files[release.patches[0].url] = ByteArray(patch.size)
    HanzioOtaUpdateClient(store, fetch).install(release)
    assertEquals("full", store.currentSnapshot().state.lastInstall?.method)
    assertEquals(release.sha256, store.currentSnapshot().state.stagedTargetSha256)
    assertTrue(store.blockedSha256s().isEmpty())
  }

  @Test fun findsTheFilesOfATrack() {
    val case = parity.getJSONObject("files")
    val config = cfg.copy(
      baseUrl = case.getString("baseUrl"),
      embeddedAssets = case.getJSONArray("embeddedAssets").map { it as String }.toSet(),
    )
    fun describe(track: JSONObject) = HanzioOtaUpdateClient.parseReleases(track, config).map { release ->
      JSONObject(mapOf(
        "version" to release.version,
        "url" to release.url,
        "assets" to JSONArray(release.assets.map { it.url }),
        "patches" to JSONArray(release.patches.map { patch ->
          JSONObject().put("url", patch.url).putOpt("data", patch.data?.let { Base64.getEncoder().encodeToString(it) })
        }),
      ))
    }
    val track = case.getJSONObject("track")
    assertEquals(case.getJSONArray("expected").toList(), JSONArray(describe(track)).toList())

    // One of its files is unknown, so starting it would leave a hole.
    track.getJSONArray("releases").getJSONObject(0).put("assets", JSONArray(listOf(0, 9)))
    assertEquals(listOf("1.1", "1.0"), describe(track).map { it.getString("version") })
  }

  @Test fun usesThePatchInTheTrackAndTheBundleInsideTheApp() {
    val case = parity.getJSONArray("patches").getJSONObject(0)
    fun bytes(key: String) = Base64.getDecoder().decode(case.getString(key))
    val (old, patch) = bytes("old") to bytes("patch")
    val records = listOf(
      HanzioOtaPatchRecord("f".repeat(64), "e".repeat(64), 1, "nothing here"),
      HanzioOtaPatchRecord(sha(old), sha(patch), patch.size, "nothing here", patch),
    )
    val store = open()
    store.embeddedBundle = { old }
    HanzioOtaUpdateClient(store, fetch).install(release("1.1", bytes("target"), patches = records))
    assertEquals(emptyList(), requests.toList())
    val report = store.currentSnapshot().state.lastInstall!!
    assertEquals("patch" to 0L, report.method to report.downloadedBytes)
    assertEquals(sha(bytes("target")), store.selectBundleForLaunch().activeSha256)
  }

  @Test fun downloadsSeveralFilesAtOnce() {
    val store = open()
    val release = release("1.1", assets = (1..4).map { image("image$it") })
    val together = CountDownLatch(5)
    HanzioOtaUpdateClient(store) { url, timeout, onBytes ->
      together.countDown()
      check(together.await(5, TimeUnit.SECONDS)) { "One after another" }
      fetch.get(url, timeout, onBytes)
    }.install(release)
    assertEquals(release.sha256, store.currentSnapshot().state.stagedTargetSha256)
    assertEquals(files.values.sumOf { it.size }.toLong(), store.currentSnapshot().state.lastInstall?.downloadedBytes)
  }

  @Test fun neverDownloadsTheSameUpdateTwiceAtOnce() {
    val store = open()
    val release = release("1.1")
    val client = HanzioOtaUpdateClient(store) { url, timeout, onBytes ->
      Thread.sleep(50)
      fetch.get(url, timeout, onBytes)
    }
    List(3) { thread { client.install(release) } }.forEach { it.join() }
    assertEquals(1, requests.size)
  }

  @Test fun goesOnWithADownloadThatBroke() {
    installAndConfirm(release("1.1"))
    val next = release("1.2", assets = listOf(image("logo")))
    val bundle = files.remove(next.url)!!
    time = System.currentTimeMillis() + 60_000 // after the files were written
    val first = open()
    val client = HanzioOtaUpdateClient(first) { url, timeout, onBytes ->
      if (url == next.url) waitFor { first.assetFile(next.assets[0].sha256).exists() }
      fetch.get(url, timeout, onBytes)
    }
    assertFails { client.install(next) }

    val store = open()
    launch(store)
    store.markReady()
    files[next.url] = bundle
    requests.clear()
    HanzioOtaUpdateClient(store, fetch).install(next)
    assertEquals(listOf("${next.sha256}.bin"), requests.toList())
  }

  @Test fun usesTheCheckThatStartedWithTheApp() {
    publishTrack(1, release("1.1"))
    val store = open()
    val client = HanzioOtaUpdateClient(store, fetch)
    client.checkEarly()
    assertEquals(1, client.fetchManifests().track?.getInt("revision"))
    assertEquals(2, requests.size)

    // The next one asks again.
    publishTrack(2, release("1.2"), release("1.1"))
    assertEquals(2, client.fetchManifests().track?.getInt("revision"))
    assertEquals(4, requests.size)

    // So does one that started before there was a connection.
    var online = false
    val early = HanzioOtaUpdateClient(store) { url, timeout, onBytes ->
      requests.add(url)
      if (!online) throw IOException("no connection")
      fetch.get(url, timeout, onBytes)
    }
    requests.clear()
    early.checkEarly()
    waitFor { requests.size == 2 }
    Thread.sleep(50)
    online = true
    assertFalse(early.fetchManifests().offline)
  }

  @Test fun skipsAWrongDownloadForADay() {
    val store = open()
    val release = release("1.1")
    files[release.url] = "something else".toByteArray()
    assertFailsWith<HanzioOtaIntegrityException> { HanzioOtaUpdateClient(store, fetch).install(release) }
    assertEquals(listOf(release.sha256), open().blockedSha256s())
    val report = open().currentSnapshot().state.lastInstall!!
    assertEquals("failed", report.outcome)
    assertNotNull(report.error)

    time += DAY
    assertTrue(store.blockedSha256s().isEmpty())

    // A server or connection that fails says nothing about the file.
    files.remove(release.url)
    assertFails { HanzioOtaUpdateClient(store, fetch).install(release) }
    assertFailsWith<IOException> {
      HanzioOtaUpdateClient(store) { _, _, _ -> throw IOException("no connection") }.install(release)
    }
    assertTrue(store.blockedSha256s().isEmpty())
  }

  @Test fun installsAFixAfterACrash() {
    val broken = release("1.1")
    val fix = release("1.2")
    installAndConfirm(broken)
    assertEquals(0, open().crashesToRecoverFrom)

    // Dies soon after `markReady`, which is too late for a rollback.
    open().let { launch(it); it.markReady() }
    val store = open()
    assertEquals(1, store.crashesToRecoverFrom)
    publishTrack(1, broken)
    HanzioOtaUpdateClient(store, fetch).recover()
    assertNull(store.currentSnapshot().state.stagedTargetSha256)

    publishTrack(2, fix, broken)
    HanzioOtaUpdateClient(store, fetch).recover()
    assertTrue(store.currentSnapshot().state.lastInstall!!.afterCrash)
    assertEquals(fix.sha256, launch(store).activeSha256)
    assertEquals(0, store.crashesToRecoverFrom)
  }

  @Test fun countsOnlyCrashesThatNeedAFix() {
    // The store build itself.
    repeat(3) { launch(open()) }
    val store = open()
    assertEquals(3, store.crashesToRecoverFrom)
    launch(store)
    store.markLeftForeground()
    assertEquals(0, open().crashesToRecoverFrom)

    // Without a screen, for example when iOS starts an app ahead of time.
    open().selectBundleForLaunch()
    assertEquals(0, open().crashesToRecoverFrom)

    // A new update that crashes is rolled back instead.
    val next = release("1.1")
    HanzioOtaUpdateClient(store, fetch).install(next)
    open().selectBundleForLaunch(opensSession = true)
    val restarted = open()
    assertEquals(0, restarted.crashesToRecoverFrom)
    assertEquals("rolled_back", restarted.selectBundleForLaunch().launchStatus)
  }

  @Test fun anErrorInTheBackgroundIsNotHeldAgainstAnUpdate() {
    val next = release("1.1")
    val store = open()
    HanzioOtaUpdateClient(store, fetch).install(next)
    store.selectBundleForLaunch()
    assertTrue(store.holdForReload())
    store.markReady()
    assertFalse(store.currentSnapshot().state.confirmed)
    assertEquals(next.sha256, store.selectBundleForLaunch().activeSha256)

    // One more chance is enough, and a version that proved itself stays.
    assertFalse(store.holdForReload())
    assertTrue(store.triggerRollback(onlyIfUnconfirmed = true))
    installAndConfirm(release("1.2"))
    assertFalse(open().also { it.selectBundleForLaunch() }.holdForReload())
  }
}
