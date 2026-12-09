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

      // Late markReady ignored when rollbackPending is true.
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
}
