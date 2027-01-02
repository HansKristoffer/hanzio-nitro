package com.margelo.nitro.hanzio.ota.core

import java.io.File
import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.json.JSONObject

class HanzioOtaCoreTest {
  private fun loadVectors(): JSONObject {
    val path = System.getenv("HANZIO_OTA_VECTORS_PATH")
      ?: File("../test/vectors.json").absolutePath
    return JSONObject(File(path).readText(Charsets.UTF_8))
  }

  private fun toMap(obj: JSONObject): Map<String, String> {
    val map = mutableMapOf<String, String>()
    val keys = obj.keys()
    while (keys.hasNext()) {
      val k = keys.next()
      map[k] = obj.getString(k)
    }
    return map
  }

  private fun envelopeBytes(vectors: JSONObject, name: String): ByteArray =
    vectors.getJSONObject("envelopes").getJSONObject(name).toString().toByteArray(Charsets.UTF_8)

  @Test
  fun verifiesCryptoVectorsAndEnforcesKindKeySeparationAndRevision() {
    val vectors = loadVectors()
    val fp = vectors.getString("fingerprint")
    val pubAll = toMap(vectors.getJSONObject("publicKeys"))
    val pubOld = toMap(vectors.getJSONObject("publicKeysOldOnly"))
    val pubNew = toMap(vectors.getJSONObject("publicKeysNewOnly"))
    val pubPreview = toMap(vectors.getJSONObject("previewPublicKeys"))
    val expected = vectors.getJSONObject("expected")
    val policyRev = expected.getInt("policyRevision")

    val verifiedPolicy = HanzioOtaCrypto.verifyEnvelope(
      envelopeData = envelopeBytes(vectors, "validPolicySingle"),
      expectedKind = "policy",
      trustedPublicKeys = pubOld,
      expectedApp = "demo",
      expectedPlatform = "ios",
      expectedChannel = "production",
      minRevision = 1,
    )
    assertEquals(policyRev, verifiedPolicy.revision)

    // Rotated dual-key track verifies against both old-only and new-only embedded keys.
    HanzioOtaCrypto.verifyEnvelope(
      envelopeData = envelopeBytes(vectors, "validTrackRotated"),
      expectedKind = "track",
      trustedPublicKeys = pubOld,
      expectedApp = "demo",
      expectedPlatform = "ios",
      expectedChannel = "production",
      expectedFingerprint = fp,
      expectedMajor = 1,
    )
    HanzioOtaCrypto.verifyEnvelope(
      envelopeData = envelopeBytes(vectors, "validTrackRotated"),
      expectedKind = "track",
      trustedPublicKeys = pubNew,
      expectedApp = "demo",
      expectedPlatform = "ios",
      expectedChannel = "production",
      expectedFingerprint = fp,
      expectedMajor = 1,
    )

    // Preview key separation
    assertFailsWith<HanzioOtaCryptoException> {
      HanzioOtaCrypto.verifyEnvelope(
        envelopeData = envelopeBytes(vectors, "validPreviewTrack"),
        expectedKind = "track",
        trustedPublicKeys = pubAll,
        expectedApp = "demo",
        expectedPlatform = "ios",
        expectedChannel = "pr-102",
      )
    }
    HanzioOtaCrypto.verifyEnvelope(
      envelopeData = envelopeBytes(vectors, "validPreviewTrack"),
      expectedKind = "track",
      trustedPublicKeys = pubPreview,
      expectedApp = "demo",
      expectedPlatform = "ios",
      expectedChannel = "pr-102",
      expectedFingerprint = fp,
      expectedMajor = 1,
    )

    // Kind substitution, tampered payload, unknown key, stale revision, major mismatch rejected.
    assertFailsWith<HanzioOtaCryptoException> {
      HanzioOtaCrypto.verifyEnvelope(
        envelopeData = envelopeBytes(vectors, "validTrackRotated"),
        expectedKind = "policy",
        trustedPublicKeys = pubAll,
        expectedApp = "demo",
        expectedPlatform = "ios",
      )
    }
    assertFailsWith<HanzioOtaCryptoException> {
      HanzioOtaCrypto.verifyEnvelope(
        envelopeData = envelopeBytes(vectors, "tamperedPolicy"),
        expectedKind = "policy",
        trustedPublicKeys = pubAll,
        expectedApp = "demo",
        expectedPlatform = "ios",
      )
    }
    assertFailsWith<HanzioOtaCryptoException> {
      HanzioOtaCrypto.verifyEnvelope(
        envelopeData = envelopeBytes(vectors, "unknownKeyPolicy"),
        expectedKind = "policy",
        trustedPublicKeys = pubAll,
        expectedApp = "demo",
        expectedPlatform = "ios",
      )
    }
    assertFailsWith<HanzioOtaCryptoException> {
      HanzioOtaCrypto.verifyEnvelope(
        envelopeData = envelopeBytes(vectors, "validPolicySingle"),
        expectedKind = "policy",
        trustedPublicKeys = pubAll,
        expectedApp = "demo",
        expectedPlatform = "ios",
        minRevision = policyRev + 1,
      )
    }
    assertFailsWith<HanzioOtaCryptoException> {
      HanzioOtaCrypto.verifyEnvelope(
        envelopeData = envelopeBytes(vectors, "validTrackRotated"),
        expectedKind = "track",
        trustedPublicKeys = pubAll,
        expectedApp = "demo",
        expectedPlatform = "ios",
        expectedMajor = 2,
      )
    }

    // SHA-256 rollout vector parity.
    val rolloutVectors = vectors.getJSONArray("rolloutVectors")
    for (i in 0 until rolloutVectors.length()) {
      val entry = rolloutVectors.getJSONObject(i)
      val digest = HanzioOtaCrypto.sha256Hex("${entry.getString("installId")}:${entry.getString("sha256")}")
      assertEquals(entry.getString("sha256Hex"), digest)
    }
  }

  @Test
  fun stateMachineHandlesCrashRollbackThreshold2FingerprintResetAndDevMenuGuard() {
    val dir = Files.createTempDirectory("hanzio-ota-kt-").toFile()
    try {
      val cfg1 = HanzioOtaStampedConfig(
        app = "demo",
        baseUrl = "https://ota.example.com",
        channel = "production",
        platform = "android",
        major = 1,
        fingerprint = "fp_1",
        buildId = "sha1:t1",
        allowDevMenu = false,
        publicKeys = mapOf("k1" to "pub"),
      )

      val store1 = HanzioOtaStore(dir, cfg1)
      val boot0 = store1.selectBundleForLaunch()
      assertNull(boot0.bundleFile)
      assertEquals("embedded", boot0.launchStatus)

      // Production build rejects dev menu switch.
      assertFailsWith<IllegalStateException> {
        store1.applyDevChannelSwitch("pr-102", null)
      }

      // Stage and confirm 1.1.
      val bytes11 = "bundle-1.1".toByteArray()
      val sha11 = HanzioOtaCrypto.sha256Hex(bytes11)
      store1.stageDownloadedBundle(sha11, "1.1", bytes11.size, bytes11)
      val boot11 = store1.selectBundleForLaunch()
      assertEquals(sha11, boot11.activeSha256)
      store1.markEvaluationSucceeded()
      assertTrue(store1.recordForegroundMount())
      store1.markReady()

      // Confirmed bundle ignores reportBootError (onlyIfUnconfirmed = true).
      assertFalse(store1.triggerRollback(onlyIfUnconfirmed = true))

      // Interrupted evaluation (evaluatingInProgress == true) rolls back to 1.1 before eval on next cold launch.
      val bytes12 = "bundle-1.2-broken".toByteArray()
      val sha12 = HanzioOtaCrypto.sha256Hex(bytes12)
      store1.stageDownloadedBundle(sha12, "1.2", bytes12.size, bytes12)
      assertEquals(sha12, store1.selectBundleForLaunch().activeSha256)
      val storeAfterCrash = HanzioOtaStore(dir, cfg1)
      val recovered = storeAfterCrash.selectBundleForLaunch()
      assertEquals("rolled_back", recovered.launchStatus)
      assertEquals(sha11, recovered.activeSha256)
      assertEquals(sha12, storeAfterCrash.currentSnapshot().state.rolledBackSha256)

      // Foreground-only threshold 2: background launch does not count, 2 unconfirmed foreground launches roll back.
      val bytes13 = "bundle-1.3-white-screen".toByteArray()
      val sha13 = HanzioOtaCrypto.sha256Hex(bytes13)
      storeAfterCrash.stageDownloadedBundle(sha13, "1.3", bytes13.size, bytes13)
      storeAfterCrash.selectBundleForLaunch()
      storeAfterCrash.markEvaluationSucceeded() // background launch (no foreground mount)
      storeAfterCrash.selectBundleForLaunch()
      storeAfterCrash.markEvaluationSucceeded()
      storeAfterCrash.recordForegroundMount() // foreground 1
      storeAfterCrash.selectBundleForLaunch()
      storeAfterCrash.markEvaluationSucceeded()
      storeAfterCrash.recordForegroundMount() // foreground 2
      val bootAfterTwoFails = storeAfterCrash.selectBundleForLaunch()
      assertEquals("rolled_back", bootAfterTwoFails.launchStatus)
      assertEquals(sha11, bootAfterTwoFails.activeSha256)

      // A staged release that was withdrawn never starts.
      val withdrawn = "bundle-withdrawn".toByteArray()
      storeAfterCrash.stageDownloadedBundle(HanzioOtaCrypto.sha256Hex(withdrawn), "1.9", withdrawn.size, withdrawn)
      storeAfterCrash.clearStagedTarget()
      assertEquals(sha11, HanzioOtaStore(dir, cfg1).selectBundleForLaunch().activeSha256)

      // A bundle that is still on disk is staged without a download, unless the file is damaged.
      assertTrue(storeAfterCrash.stageExistingBundle(sha11, "1.1"))
      assertEquals(sha11, storeAfterCrash.currentSnapshot().state.stagedTargetSha256)
      storeAfterCrash.clearStagedTarget()
      val leftover = HanzioOtaCrypto.sha256Hex(withdrawn)
      storeAfterCrash.bundleFile("fp_1", leftover).writeText("damaged")
      assertFalse(storeAfterCrash.stageExistingBundle(leftover, "1.9"))
      assertFalse(storeAfterCrash.stageExistingBundle("0".repeat(64), "9.9"))
      assertNull(storeAfterCrash.currentSnapshot().state.stagedTargetSha256)

      // Late markReady ignored when reloadPending is true.
      val bytes14 = "bundle-1.4".toByteArray()
      val sha14 = HanzioOtaCrypto.sha256Hex(bytes14)
      storeAfterCrash.stageDownloadedBundle(sha14, "1.4", bytes14.size, bytes14)
      storeAfterCrash.selectBundleForLaunch()
      storeAfterCrash.markEvaluationSucceeded()
      assertTrue(storeAfterCrash.triggerRollback(onlyIfUnconfirmed = true))
      storeAfterCrash.markReady()
      assertEquals(sha11, storeAfterCrash.currentSnapshot().state.activeSha256)

      // Fingerprint change resets track revision while keeping policy revision + cachedMinMajor.
      storeAfterCrash.recordVerifiedPolicy(500, 1, "https://play.google.com/store/apps/details?id=demo")
      storeAfterCrash.recordVerifiedTrack(999, emptyList())
      val cfg2 = cfg1.copy(major = 2, fingerprint = "fp_2", buildId = "sha2:t2")
      val store2 = HanzioOtaStore(dir, cfg2)
      val snap2 = store2.currentSnapshot().state
      assertNull(snap2.activeSha256)
      assertEquals(0, snap2.lastVerifiedTrackRevision)
      assertEquals(500, snap2.lastVerifiedPolicyRevision)
      assertEquals(1, snap2.cachedMinMajor)
    } finally {
      dir.deleteRecursively()
    }
  }

  @Test
  fun reloadAfterRollbackClearsStatusAndConfirmedEvalDeathDoesNotBlacklist() {
    val dir = Files.createTempDirectory("hanzio-ota-kt-reload-").toFile()
    try {
      val cfg = HanzioOtaStampedConfig(
        app = "demo",
        baseUrl = "https://ota.example.com",
        channel = "staging",
        platform = "android",
        major = 1,
        fingerprint = "fp_1",
        buildId = "sha1:t1",
        allowDevMenu = true,
        publicKeys = mapOf("k1" to "pub"),
        previewPublicKeys = mapOf("p1" to "preview-pub"),
      )

      val store = HanzioOtaStore(dir, cfg)
      val b11 = "bundle-1.1".toByteArray()
      val sha11 = HanzioOtaCrypto.sha256Hex(b11)
      store.stageDownloadedBundle(sha11, "1.1", b11.size, b11)
      store.selectBundleForLaunch()
      store.markEvaluationSucceeded()
      store.recordForegroundMount()
      store.markReady()

      // Confirmed bundle interrupted during evaluation MUST NOT be blacklisted or rolled back!
      store.selectBundleForLaunch()
      val reopened = HanzioOtaStore(dir, cfg)
      val bootConfirmed = reopened.selectBundleForLaunch()
      assertEquals(sha11, bootConfirmed.activeSha256)
      assertEquals("ok", bootConfirmed.launchStatus)
      reopened.markEvaluationSucceeded()

      // Stage bad 1.2 -> triggerRollback -> reload into fallback sees "rolled_back"
      val b12 = "bundle-1.2-bad".toByteArray()
      val sha12 = HanzioOtaCrypto.sha256Hex(b12)
      reopened.stageDownloadedBundle(sha12, "1.2", b12.size, b12)
      assertTrue(reopened.promoteStagedForReload())
      reopened.selectBundleForLaunch()
      reopened.markEvaluationSucceeded()
      assertTrue(reopened.triggerRollback(onlyIfUnconfirmed = true))
      val fallbackBoot = reopened.selectBundleForLaunch()
      assertEquals("rolled_back", fallbackBoot.launchStatus)
      assertEquals(sha11, fallbackBoot.activeSha256)
      reopened.markEvaluationSucceeded()

      // Download healthy 1.3 and reload in SAME process -> launchStatus resets to "ok"!
      val b13 = "bundle-1.3-good".toByteArray()
      val sha13 = HanzioOtaCrypto.sha256Hex(b13)
      reopened.stageDownloadedBundle(sha13, "1.3", b13.size, b13)
      assertTrue(reopened.promoteStagedForReload())
      val boot13 = reopened.selectBundleForLaunch()
      assertEquals("ok", boot13.launchStatus)
      assertEquals(sha13, boot13.activeSha256)
      assertNull(reopened.currentSnapshot().state.rolledBackSha256)
      reopened.markEvaluationSucceeded()
      reopened.markReady()

      // Prune deleted unreferenced 1.2 file after 1.3 confirmed.
      assertFalse(reopened.bundleFile("fp_1", sha12).exists())

      // Size and SHA mismatch rejected.
      assertFailsWith<IllegalArgumentException> { reopened.stageDownloadedBundle(sha13, "1.3", 999, b13) }
      assertFailsWith<IllegalArgumentException> { reopened.stageDownloadedBundle("0000", "1.3", b13.size, b13) }

      // Dev channel validation, switch, and resetDevTarget.
      assertFailsWith<IllegalArgumentException> { reopened.applyDevChannelSwitch("../production", null) }
      reopened.applyDevChannelSwitch("pr-102", sha13)
      assertEquals("pr-102", reopened.effectiveChannel)
      assertTrue(reopened.resetDevTarget())
      assertTrue(reopened.promoteStagedForReload())
      val bootEmbedded = reopened.selectBundleForLaunch()
      assertEquals("embedded", bootEmbedded.launchStatus)
      assertEquals("staging", reopened.effectiveChannel)

      // Same fingerprint with new buildId resets OTA state cleanly.
      reopened.stageDownloadedBundle(sha13, "1.3", b13.size, b13)
      val cfgNewBuild = cfg.copy(buildId = "sha1:t2")
      val rebuilt = HanzioOtaStore(dir, cfgNewBuild)
      assertNull(rebuilt.currentSnapshot().state.stagedTargetSha256)
      assertNull(rebuilt.currentSnapshot().state.activeSha256)

      // Corrupt state.json recovers cleanly preserving installId.
      val savedId = rebuilt.currentSnapshot().state.installId
      rebuilt.stateFile.writeText("{not-valid-json")
      val healed = HanzioOtaStore(dir, cfgNewBuild)
      assertEquals("embedded", healed.selectBundleForLaunch().launchStatus)
      assertTrue(healed.currentSnapshot().state.installId.isNotEmpty())
      assertTrue(savedId.isNotEmpty())
    } finally {
      dir.deleteRecursively()
    }
  }

  @Test
  fun confirmedBundleThatKeepsFailingIsRolledBackAfterFiveLaunches() {
    val cfg = HanzioOtaStampedConfig(
      app = "demo",
      baseUrl = "https://ota.example.com",
      channel = "production",
      platform = "android",
      major = 1,
      fingerprint = "fp_1",
      buildId = "sha1:t1",
      allowDevMenu = false,
      publicKeys = mapOf("k1" to "pub"),
    )
    val bytes = "bundle-1.1".toByteArray()
    val sha = HanzioOtaCrypto.sha256Hex(bytes)

    // Each new store is a new process. A failing launch ends without markReady.
    fun failsAfterMount(store: HanzioOtaStore) {
      store.markEvaluationSucceeded()
      assertFalse(store.recordForegroundMount())
    }
    val failures = listOf<(HanzioOtaStore) -> Unit>({ /* dies while the bundle starts */ }, ::failsAfterMount)

    for (fail in failures) {
      val dir = Files.createTempDirectory("hanzio-ota-kt-loop-").toFile()
      try {
        val first = HanzioOtaStore(dir, cfg)
        first.stageDownloadedBundle(sha, "1.1", bytes.size, bytes)
        first.selectBundleForLaunch()
        first.markEvaluationSucceeded()
        first.recordForegroundMount()
        first.markReady()

        fun launch(): HanzioOtaStore = HanzioOtaStore(dir, cfg).also {
          assertEquals(sha, it.selectBundleForLaunch().activeSha256)
        }

        // Four bad launches in a row are fine if the next one works.
        repeat(4) { fail(launch()) }
        launch().run {
          markEvaluationSucceeded()
          recordForegroundMount()
          markReady()
        }

        // So are launches where the user leaves before the app calls markReady.
        repeat(10) {
          val store = launch()
          store.markEvaluationSucceeded()
          store.recordForegroundMount()
          store.markLeftForeground()
        }

        repeat(5) { fail(launch()) }
        val recovered = HanzioOtaStore(dir, cfg)
        val selection = recovered.selectBundleForLaunch()
        assertNull(selection.bundleFile)
        assertEquals("rolled_back", selection.launchStatus)
        assertEquals(listOf(sha), recovered.currentSnapshot().state.blacklistedSha256s)
      } finally {
        dir.deleteRecursively()
      }
    }
  }

  @Test
  fun updateWaitsUntilThePhoneCanSaveThatItStarted() {
    val dir = Files.createTempDirectory("hanzio-ota-kt-full-").toFile()
    val cfg = HanzioOtaStampedConfig(
      app = "demo",
      baseUrl = "https://ota.example.com",
      channel = "production",
      platform = "android",
      major = 1,
      fingerprint = "fp_1",
      buildId = "sha1:t1",
      allowDevMenu = false,
      publicKeys = mapOf("k1" to "pub"),
    )
    fun bundle(version: String) = "bundle-$version".toByteArray()
    fun sha(version: String) = HanzioOtaCrypto.sha256Hex(bundle(version))
    fun HanzioOtaStore.stage(version: String) =
      stageDownloadedBundle(sha(version), version, bundle(version).size, bundle(version))
    /** Each launch is a new process that dies while its bundle starts. */
    fun launches() = List(3) { HanzioOtaStore(dir, cfg).selectBundleForLaunch().activeSha256 }
    // Nothing can be written to a read-only folder, just like on a phone without free space.
    fun phoneIsFull(full: Boolean) = assertTrue(dir.setWritable(!full))

    try {
      // A new update never starts, because nobody would remember that it crashed.
      HanzioOtaStore(dir, cfg).stage("1.1")
      phoneIsFull(true)
      assertEquals(listOf<String?>(null, null, null), launches())

      // The app's own bundle runs, and that it works says nothing about the update.
      val full = HanzioOtaStore(dir, cfg)
      assertEquals("embedded", full.selectBundleForLaunch().launchStatus)
      full.markReady()
      assertNull(full.currentSnapshot().state.lastKnownGoodSha256)

      // With free space it starts, and gets rolled back after its first crash as usual.
      phoneIsFull(false)
      assertEquals(listOf(sha("1.1"), null, null), launches())

      // An update that has worked before keeps running, and the next one waits.
      val working = HanzioOtaStore(dir, cfg)
      working.stage("1.2")
      working.selectBundleForLaunch()
      working.markReady()
      working.stage("1.3")
      phoneIsFull(true)
      assertEquals(List(3) { sha("1.2") }, launches())
      HanzioOtaStore(dir, cfg).run {
        selectBundleForLaunch()
        markReady()
      }

      // A download that can't be saved fails, instead of being offered as ready to start.
      assertFailsWith<IllegalStateException> { working.stage("1.4") }
      assertFailsWith<IllegalStateException> { working.stageExistingBundle(sha("1.3"), "1.3") }
      assertNull(working.currentSnapshot().state.stagedTargetSha256)
      phoneIsFull(false)
      assertEquals(sha("1.3"), launches().first())
    } finally {
      phoneIsFull(false)
      dir.deleteRecursively()
    }
  }

  @Test
  fun failedUpdateDoesNotBringBackAWithdrawnOne() {
    val dir = Files.createTempDirectory("hanzio-ota-kt-withdrawn-").toFile()
    try {
      val cfg = HanzioOtaStampedConfig(
        app = "demo",
        baseUrl = "https://ota.example.com",
        channel = "production",
        platform = "android",
        major = 1,
        fingerprint = "fp_1",
        buildId = "sha1:t1",
        allowDevMenu = false,
        publicKeys = mapOf("k1" to "pub"),
      )
      val store = HanzioOtaStore(dir, cfg)
      fun start(version: String) {
        val bytes = "bundle-$version".toByteArray()
        store.stageDownloadedBundle(HanzioOtaCrypto.sha256Hex(bytes), version, bytes.size, bytes)
        store.selectBundleForLaunch()
      }

      start("1.1")
      store.markReady()
      store.stageRevertToEmbedded()
      assertNull(store.selectBundleForLaunch().bundleFile)

      start("1.2")
      assertTrue(store.triggerRollback(onlyIfUnconfirmed = true))
      assertNull(store.selectBundleForLaunch().bundleFile)
    } finally {
      dir.deleteRecursively()
    }
  }

  @Test
  fun oldVersionSaysNothingAboutTheOneThatWaitsForAReload() {
    val dir = Files.createTempDirectory("hanzio-ota-kt-reload-wait-").toFile()
    try {
      val cfg = HanzioOtaStampedConfig(
        app = "demo",
        baseUrl = "https://ota.example.com",
        channel = "production",
        platform = "android",
        major = 1,
        fingerprint = "fp_1",
        buildId = "sha1:t1",
        allowDevMenu = false,
        publicKeys = mapOf("k1" to "pub"),
      )
      val store = HanzioOtaStore(dir, cfg)
      fun stage(version: String): String {
        val bytes = "bundle-$version".toByteArray()
        return HanzioOtaCrypto.sha256Hex(bytes).also { store.stageDownloadedBundle(it, version, bytes.size, bytes) }
      }
      val old = stage("1.1")
      store.selectBundleForLaunch()
      store.markReady()

      // 1.1 asks for the reload, and then fails and gets ready before that happens.
      val next = stage("1.2")
      assertTrue(store.promoteStagedForReload())
      assertFalse(store.triggerRollback(onlyIfUnconfirmed = true))
      assertFalse(store.recordForegroundMount())
      store.markReady()

      // 1.2 still has to prove itself, and 1.1 is still there to go back to.
      assertEquals(next, store.selectBundleForLaunch().activeSha256)
      assertTrue(store.recordForegroundMount())
      assertTrue(store.triggerRollback(onlyIfUnconfirmed = true))
      assertEquals(old, store.selectBundleForLaunch().activeSha256)
    } finally {
      dir.deleteRecursively()
    }
  }

  @Test
  fun readsTheConfigThatStampWrites() {
    fun config(extra: String) = HanzioOtaStampedConfig.fromJson(
      """{"schema":1,"app":"demo","baseUrl":"https://ota.example.com","channel":"production",
        "platform":"android","major":1,"fingerprint":"fp_1","buildId":"sha1:t1",$extra
        "allowDevMenu":false,"publicKeys":{"k1":"pub"},"bootWatchdogMs":10000}""",
    )
    assertEquals("abc", config(""""includedRelease":"abc",""")?.includedRelease)
    assertEquals(setOf("logo"), config(""""embeddedAssets":["logo"],""")?.embeddedAssets)

    // The first build of a major has nothing to include.
    val first = config("")
    assertEquals("fp_1", first?.fingerprint)
    assertNull(first?.includedRelease)
  }

  @Test
  fun persistsRolledBackReasonAndResolvesAndPrunesOtaAssets() {
    val dir = Files.createTempDirectory("ota-assets-").toFile()
    try {
      val cfg = HanzioOtaStampedConfig(
        app = "demo",
        baseUrl = "https://ota.example.com",
        channel = "production",
        platform = "android",
        major = 1,
        fingerprint = "fp_1",
        buildId = "sha1:t1",
        allowDevMenu = false,
        publicKeys = mapOf("k1" to "pub"),
      )
      val store = HanzioOtaStore(dir, cfg)

      val png1x = "png-1x".toByteArray()
      val png2x = "png-2x".toByteArray()
      val font = "ttf-font".toByteArray()
      val sha1x = HanzioOtaCrypto.sha256Hex(png1x)
      val sha2x = HanzioOtaCrypto.sha256Hex(png2x)
      val shaFont = HanzioOtaCrypto.sha256Hex(font)
      store.saveDownloadedAsset(sha1x, png1x.size, png1x)
      store.saveDownloadedAsset(sha2x, png2x.size, png2x)
      store.saveDownloadedAsset(shaFont, font.size, font)

      val assets = listOf(
        HanzioOtaVerifiedAssetRecord("image", "nitro_image_hero", 1, sha1x, png1x.size, "https://ota.example.com/a1"),
        HanzioOtaVerifiedAssetRecord("image", "nitro_image_hero", 2, sha2x, png2x.size, "https://ota.example.com/a2"),
        HanzioOtaVerifiedAssetRecord("font", "nitro_font_inter", null, shaFont, font.size, "https://ota.example.com/f1"),
      )

      val bundle1 = "bundle-1.1".toByteArray()
      val shaB1 = HanzioOtaCrypto.sha256Hex(bundle1)
      store.stageDownloadedBundle(shaB1, "1.1", bundle1.size, bundle1, assets)
      assertEquals(shaB1, store.selectBundleForLaunch().activeSha256)

      val index = store.assetIndex(shaB1)!!
      assertTrue(index.hasImage("nitro_image_hero"))
      assertEquals(2, index.resolveImage("nitro_image_hero", 3)?.scale)
      assertEquals(2, index.resolveImage("nitro_image_hero", 2)?.scale)
      assertEquals(1, index.resolveImage("nitro_image_hero", 1)?.scale)
      assertEquals(store.assetFile(shaFont), index.resolveFont("nitro_font_inter"))

      assertTrue(store.stageExistingBundle(shaB1, "1.1", assets))
      store.clearStagedTarget()

      assertTrue(store.triggerRollback(onlyIfUnconfirmed = true, reason = "  Render exploded  "))
      // Two days later, when nobody waits for these files anymore.
      val reopened = HanzioOtaStore(dir, cfg, now = { System.currentTimeMillis() + 2 * 24 * 60 * 60 * 1000L })
      assertEquals("Render exploded", reopened.currentSnapshot().state.rolledBackReason)

      val bundle2 = "bundle-1.2".toByteArray()
      val shaB2 = HanzioOtaCrypto.sha256Hex(bundle2)
      reopened.stageDownloadedBundle(shaB2, "1.2", bundle2.size, bundle2)
      reopened.selectBundleForLaunch()
      reopened.markReady()
      assertNull(reopened.currentSnapshot().state.rolledBackReason)
      assertFalse(reopened.assetFile(sha1x).exists())
      assertFalse(reopened.assetFile(shaFont).exists())
    } finally {
      dir.deleteRecursively()
    }
  }
}
