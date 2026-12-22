package com.margelo.nitro.hanzio.ota

import com.margelo.nitro.core.Promise
import com.margelo.nitro.hanzio.ota.core.HANZIO_OTA_EMBEDDED_TARGET
import com.margelo.nitro.hanzio.ota.core.HanzioOtaCrypto
import com.margelo.nitro.hanzio.ota.core.HanzioOtaCryptoException
import com.margelo.nitro.hanzio.ota.core.HanzioOtaStore
import com.margelo.nitro.hanzio.ota.core.HanzioOtaVerifiedReleaseRecord
import java.net.HttpURLConnection
import java.net.URL
import org.json.JSONArray
import org.json.JSONObject

class HybridHanzioOta : HybridHanzioOtaSpec() {
  override fun getState(): NativeOtaState {
    val store = HanzioOtaBoot.requireStore()
    val snap = store.currentSnapshot()
    val cfg = store.config
    val st = snap.state
    return NativeOtaState(
      activeSha256 = st.activeSha256 ?: "",
      activeVersion = st.activeVersion ?: "",
      major = (cfg?.major ?: 0).toDouble(),
      fingerprint = cfg?.fingerprint ?: "",
      channel = store.effectiveChannel,
      defaultChannel = cfg?.channel ?: "",
      allowDevMenu = cfg?.allowDevMenu ?: false,
      pinnedSha256 = st.pinnedSha256 ?: "",
      installId = st.installId,
      launchStatus = snap.launchStatus,
      rolledBackSha256 = st.rolledBackSha256 ?: "",
      rolledBackVersion = st.rolledBackVersion ?: "",
      stagedTargetSha256 = st.stagedTargetSha256 ?: "",
      blacklistedSha256sJson = JSONArray(st.blacklistedSha256s).toString(),
      cachedMinMajor = st.cachedMinMajor.toDouble(),
      cachedStoreUrl = st.cachedStoreUrl ?: "",
    )
  }

  override fun markReady() {
    HanzioOtaBoot.cancelWatchdog()
    HanzioOtaBoot.requireStore().markReady()
  }

  override fun reportBootError(reason: String) {
    if (HanzioOtaBoot.requireStore().triggerRollback(onlyIfUnconfirmed = true)) {
      HanzioOtaBoot.requestReload()
    }
  }

  override fun fetchVerifiedManifests(): Promise<NativeVerifiedFetch> =
    Promise.async {
      val store = HanzioOtaBoot.requireStore()
      val cfg = store.config ?: return@async NativeVerifiedFetch("", "", false, "")
      val channel = store.effectiveChannel
      val snap = store.currentSnapshot().state
      val base = cfg.baseUrl.trimEnd('/')
      val policyUrl = "$base/${cfg.app}/${cfg.platform}/$channel/policy.json"
      val trackUrl = "$base/${cfg.app}/${cfg.platform}/$channel/tracks/${cfg.fingerprint}.json"

      var policyJson = ""
      var trackJson = ""
      var offline = false
      var verificationError = ""

      // 1. Policy fetch (production/staging publicKeys only).
      try {
        val (status, bytes) = fetchHttps(policyUrl)
        if (status == 200 && bytes != null) {
          val verified = HanzioOtaCrypto.verifyEnvelope(
            envelopeData = bytes,
            expectedKind = "policy",
            trustedPublicKeys = cfg.publicKeys,
            expectedApp = cfg.app,
            expectedPlatform = cfg.platform,
            expectedChannel = channel,
            minRevision = snap.lastVerifiedPolicyRevision,
          )
          policyJson = verified.rawJsonString
          val minMajor = if (verified.jsonObject.has("minMajor") && !verified.jsonObject.isNull("minMajor")) {
            verified.jsonObject.optInt("minMajor", 0)
          } else null
          val storeUrl = if (verified.jsonObject.has("storeUrl") && !verified.jsonObject.isNull("storeUrl")) {
            verified.jsonObject.optString("storeUrl", "").ifEmpty { null }
          } else null
          store.recordVerifiedPolicy(verified.revision, minMajor, storeUrl)
        } else if (status != 404) {
          offline = true
        }
      } catch (e: HanzioOtaCryptoException) {
        verificationError = e.message ?: "Policy verification failed"
      } catch (e: IllegalArgumentException) {
        verificationError = e.message ?: "Refusing non-HTTPS OTA policy URL."
      } catch (_: Exception) {
        offline = true
      }

      // 2. Track fetch (previewPublicKeys accepted ONLY on non-default channels when allowDevMenu == true).
      if (verificationError.isEmpty()) {
        try {
          val (status, bytes) = fetchHttps(trackUrl)
          if (status == 200 && bytes != null) {
            val verified = HanzioOtaCrypto.verifyEnvelope(
              envelopeData = bytes,
              expectedKind = "track",
              trustedPublicKeys = store.trustedKeysForChannel(channel),
              expectedApp = cfg.app,
              expectedPlatform = cfg.platform,
              expectedChannel = channel,
              expectedFingerprint = cfg.fingerprint,
              expectedMajor = cfg.major,
              minRevision = snap.lastVerifiedTrackRevision,
            )
            trackJson = verified.rawJsonString
            store.recordVerifiedTrack(verified.revision, parseReleaseRecords(verified.jsonObject))
          } else if (status != 404) {
            offline = true
          }
        } catch (e: HanzioOtaCryptoException) {
          verificationError = e.message ?: "Track verification failed"
        } catch (e: IllegalArgumentException) {
          verificationError = e.message ?: "Refusing non-HTTPS OTA track URL."
        } catch (_: Exception) {
          offline = true
        }
      }

      NativeVerifiedFetch(policyJson, trackJson, offline, verificationError)
    }

  override fun downloadRelease(sha256: String): Promise<Boolean> =
    Promise.async {
      val store = HanzioOtaBoot.requireStore()
      val record = store.verifiedRelease(sha256)
        ?: throw IllegalArgumentException("Release $sha256 was not present in the last natively verified track.")
      if (store.stageExistingBundle(record.sha256, record.version)) return@async true
      val (status, bytes) = fetchHttps(record.url, readTimeoutMs = 60_000)
      if (status != 200 || bytes == null) {
        throw IllegalStateException("Failed to download OTA bundle (HTTP $status).")
      }
      store.stageDownloadedBundle(record.sha256, record.version, record.size, bytes)
      true
    }

  override fun stageRevertToEmbedded() {
    HanzioOtaBoot.requireStore().stageRevertToEmbedded()
  }

  override fun clearStagedTarget() {
    HanzioOtaBoot.requireStore().clearStagedTarget()
  }

  override fun applyStagedAndReload() {
    if (HanzioOtaBoot.requireStore().promoteStagedForReload()) {
      HanzioOtaBoot.requestReload()
    }
  }

  override fun sha256Hex(input: String): String = HanzioOtaCrypto.sha256Hex(input)

  override fun fetchDevIndex(): Promise<String> =
    Promise.async {
      val store = HanzioOtaBoot.requireStore()
      val cfg = store.config
      if (cfg == null || !cfg.allowDevMenu) {
        throw IllegalStateException("Dev menu is disabled on this build.")
      }
      val base = cfg.baseUrl.trimEnd('/')
      val (status, bytes) = fetchHttps("$base/${cfg.app}/${cfg.platform}/dev-index.json")
      if (status != 200 || bytes == null) {
        throw IllegalStateException("Failed to fetch dev-index.json (HTTP $status).")
      }
      val verified = HanzioOtaCrypto.verifyEnvelope(
        envelopeData = bytes,
        expectedKind = "dev-index",
        trustedPublicKeys = store.trustedKeysForDevIndex(),
        expectedApp = cfg.app,
        expectedPlatform = cfg.platform,
      )
      verified.rawJsonString
    }

  override fun setDevTarget(channel: String, pinnedSha256: String): Promise<Boolean> =
    Promise.async {
      val store = HanzioOtaBoot.requireStore()
      val cfg = store.config
      if (cfg == null || !cfg.allowDevMenu) {
        throw IllegalStateException("Dev menu is disabled on this build.")
      }
      if (!HanzioOtaStore.isValidChannel(channel)) {
        throw IllegalArgumentException("Invalid OTA channel name: $channel")
      }
      val pinValue = pinnedSha256.ifEmpty { null }

      if (pinValue == HANZIO_OTA_EMBEDDED_TARGET) {
        store.applyDevChannelSwitch(channel, pinValue)
        store.stageRevertToEmbedded()
        if (store.promoteStagedForReload()) {
          HanzioOtaBoot.requestReload()
        }
        return@async true
      }

      // Fetch and verify the target track + bundle BEFORE mutating persisted channel/LKG state.
      val base = cfg.baseUrl.trimEnd('/')
      val trackUrl = "$base/${cfg.app}/${cfg.platform}/$channel/tracks/${cfg.fingerprint}.json"
      val (status, bytes) = fetchHttps(trackUrl)
      if (status != 200 || bytes == null) {
        throw IllegalStateException("No compatible track found on channel $channel (HTTP $status).")
      }
      val verified = HanzioOtaCrypto.verifyEnvelope(
        envelopeData = bytes,
        expectedKind = "track",
        trustedPublicKeys = store.trustedKeysForChannel(channel),
        expectedApp = cfg.app,
        expectedPlatform = cfg.platform,
        expectedChannel = channel,
        expectedFingerprint = cfg.fingerprint,
        expectedMajor = cfg.major,
      )
      val releases = parseReleaseRecords(verified.jsonObject)

      val selected = if (pinValue != null) releases.firstOrNull { it.sha256 == pinValue } else releases.firstOrNull()
      if (pinValue != null && selected == null) {
        throw IllegalArgumentException("Pinned release $pinValue was not found on channel $channel.")
      }

      if (selected == null) {
        store.applyDevChannelSwitch(channel, null)
        store.recordVerifiedTrack(verified.revision, releases)
        store.stageRevertToEmbedded()
        if (store.promoteStagedForReload()) {
          HanzioOtaBoot.requestReload()
        }
        return@async true
      }

      val (bundleStatus, bundleBytes) = fetchHttps(selected.url, readTimeoutMs = 60_000)
      if (bundleStatus != 200 || bundleBytes == null) {
        throw IllegalStateException("Failed to download OTA bundle (HTTP $bundleStatus).")
      }
      if (bundleBytes.size != selected.size || selected.size <= 0) {
        throw IllegalArgumentException("Downloaded OTA bundle size mismatch.")
      }
      if (HanzioOtaCrypto.sha256Hex(bundleBytes) != selected.sha256) {
        throw IllegalArgumentException("Downloaded OTA bundle SHA-256 mismatch.")
      }

      store.applyDevChannelSwitch(channel, pinValue)
      store.recordVerifiedTrack(verified.revision, releases)
      store.stageDownloadedBundle(selected.sha256, selected.version, selected.size, bundleBytes)
      if (store.promoteStagedForReload()) {
        HanzioOtaBoot.requestReload()
      }
      true
    }

  override fun resetDevTarget() {
    val store = HanzioOtaBoot.requireStore()
    if (store.resetDevTarget()) {
      store.promoteStagedForReload()
      HanzioOtaBoot.requestReload()
    }
  }

  companion object : HybridHanzioOtaSpec.Companion {
    override fun constructor(): HybridHanzioOta = HybridHanzioOta()

    private fun fetchHttps(urlString: String, readTimeoutMs: Int = 15_000): Pair<Int, ByteArray?> {
      val url = URL(urlString)
      if (!url.protocol.equals("https", ignoreCase = true)) {
        throw IllegalArgumentException("Refusing non-HTTPS OTA URL.")
      }
      val conn = (url.openConnection() as HttpURLConnection).apply {
        requestMethod = "GET"
        connectTimeout = 15_000
        readTimeout = readTimeoutMs
        instanceFollowRedirects = true
      }
      try {
        val code = conn.responseCode
        val body = if (code == 200) conn.inputStream.use { it.readBytes() } else null
        return Pair(code, body)
      } finally {
        conn.disconnect()
      }
    }

    private fun parseReleaseRecords(obj: JSONObject): List<HanzioOtaVerifiedReleaseRecord> {
      val arr = obj.optJSONArray("releases") ?: return emptyList()
      val out = mutableListOf<HanzioOtaVerifiedReleaseRecord>()
      for (i in 0 until arr.length()) {
        val item = arr.optJSONObject(i) ?: continue
        val sha = item.optString("sha256", "")
        val ver = item.optString("version", "")
        val size = item.optInt("size", 0)
        val url = item.optString("url", "")
        if (sha.isNotEmpty() && ver.isNotEmpty() && size > 0 && url.isNotEmpty()) {
          out.add(HanzioOtaVerifiedReleaseRecord(sha, ver, size, url))
        }
      }
      return out
    }
  }
}
