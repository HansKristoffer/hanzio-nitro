package com.margelo.nitro.hanzio.ota.core

import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.CompletableFuture
import org.json.JSONObject

class HanzioOtaResponse(val status: Int, val body: ByteArray?)

/** One HTTPS request. Tests replace it. `onBytes` gets the size of every piece of the body. */
fun interface HanzioOtaFetch {
  fun get(url: String, readTimeoutMs: Int, onBytes: (Int) -> Unit): HanzioOtaResponse
}

class HanzioOtaManifests(
  val policyJson: String,
  val trackJson: String,
  val offline: Boolean,
  val verificationError: String,
  val track: JSONObject?,
)

/** Reads the signed files and installs updates. Used by JavaScript, and without it after a crash. */
class HanzioOtaUpdateClient(
  private val store: HanzioOtaStore,
  private val fetch: HanzioOtaFetch = HanzioOtaHttp,
) {
  fun fetchManifests(): HanzioOtaManifests {
    val cfg = store.config ?: return HanzioOtaManifests("", "", false, "", null)
    val channel = store.effectiveChannel
    val snap = store.currentSnapshot().state

    // Both at once, which halves the wait.
    val policyFuture = CompletableFuture.supplyAsync { tryGet(url("$channel/policy.json")) }
    val trackResponse = tryGet(url("$channel/tracks/${cfg.fingerprint}.json"))
    val policyResponse = policyFuture.join()

    var policyJson = ""
    var offline = listOf(policyResponse, trackResponse).any { it == null || (it.status != 200 && it.status != 404) }

    policyResponse?.takeIf { it.status == 200 }?.body?.let { body ->
      try {
        // Production keys only. A preview key can't force a store update.
        val verified = HanzioOtaCrypto.verifyEnvelope(
          envelopeData = body,
          expectedKind = "policy",
          trustedPublicKeys = cfg.publicKeys,
          expectedApp = cfg.app,
          expectedPlatform = cfg.platform,
          expectedChannel = channel,
          minRevision = snap.lastVerifiedPolicyRevision,
        )
        policyJson = verified.rawJsonString
        val minMajor = verified.jsonObject.optInt("minMajor", 0)
        val storeUrl = if (verified.jsonObject.isNull("storeUrl")) null else verified.jsonObject.optString("storeUrl").ifEmpty { null }
        store.recordVerifiedPolicy(verified.revision, minMajor, storeUrl)
      } catch (e: HanzioOtaCryptoException) {
        return HanzioOtaManifests("", "", offline, e.message ?: "Policy verification failed", null)
      } catch (_: Exception) {
        offline = true
      }
    }

    trackResponse?.takeIf { it.status == 200 }?.body?.let { body ->
      try {
        val verified = verifyTrack(cfg, channel, body, snap.lastVerifiedTrackRevision)
        store.recordVerifiedTrack(verified.revision, parseReleases(verified.jsonObject))
        return HanzioOtaManifests(policyJson, verified.rawJsonString, offline, "", verified.jsonObject)
      } catch (e: HanzioOtaCryptoException) {
        return HanzioOtaManifests(policyJson, "", offline, e.message ?: "Track verification failed", null)
      } catch (_: Exception) {
        offline = true
      }
    }
    return HanzioOtaManifests(policyJson, "", offline, "", null)
  }

  /** The signed list of updates of another channel, for the developer menu. */
  fun fetchTrack(channel: String): HanzioOtaVerifiedEnvelope {
    val cfg = checkNotNull(store.config) { "OTA is disabled on this build." }
    val response = fetch.get(url("$channel/tracks/${cfg.fingerprint}.json"), MANIFEST_TIMEOUT_MS) {}
    val body = response.body
    check(response.status == 200 && body != null) {
      "No compatible track found on channel $channel (HTTP ${response.status})."
    }
    return verifyTrack(cfg, channel, body, 0)
  }

  fun fetchDevIndex(): String {
    val cfg = checkNotNull(store.config) { "OTA is disabled on this build." }
    val response = fetch.get(url("dev-index.json"), MANIFEST_TIMEOUT_MS) {}
    val body = response.body
    check(response.status == 200 && body != null) { "Failed to fetch dev-index.json (HTTP ${response.status})." }
    return HanzioOtaCrypto.verifyEnvelope(
      envelopeData = body,
      expectedKind = "dev-index",
      trustedPublicKeys = store.trustedKeysForDevIndex(),
      expectedApp = cfg.app,
      expectedPlatform = cfg.platform,
    ).rawJsonString
  }

  /**
   * Downloads what this phone doesn't have yet and stages the update for the next launch.
   * `onVerified` runs once everything is here, right before the update is staged.
   */
  fun install(
    release: HanzioOtaVerifiedReleaseRecord,
    afterCrash: Boolean = false,
    onVerified: () -> Unit = {},
    onProgress: (downloaded: Long, total: Long) -> Unit = { _, _ -> },
  ) {
    store.protectDownload(release)
    try {
      if (store.stageExistingBundle(release.sha256, release.version, release.assets)) {
        onVerified()
        return
      }
      val startedAt = System.nanoTime()
      val progress = Progress(onProgress)
      var method = "full"
      fun report(error: String?) = store.recordInstall(
        HanzioOtaInstallReport(
          sha256 = release.sha256,
          version = release.version,
          outcome = if (error == null) "staged" else "failed",
          method = method,
          afterCrash = afterCrash,
          downloadedBytes = progress.downloaded,
          durationMs = (System.nanoTime() - startedAt) / 1_000_000,
          finishedAtMs = System.currentTimeMillis(),
          error = error?.take(512),
        ),
      )
      try {
        val assets = release.assets.distinctBy { it.sha256 }.filter { !store.hasValidAsset(it.sha256, it.size) }
        val hasBundle = store.readBundle(release.sha256) != null
        val patch = if (hasBundle) null else store.findPatchBase(release)
        progress.total = assets.sumOf { it.size.toLong() } +
          (if (hasBundle) 0 else patch?.first?.size ?: release.size)

        for (asset in assets) {
          store.saveDownloadedAsset(asset.sha256, asset.size, download(asset.url, "OTA asset ${asset.name}", progress))
        }
        if (hasBundle) {
          method = "assets"
          check(store.stageExistingBundle(release.sha256, release.version, release.assets)) {
            "The files of this OTA update are gone again"
          }
          onVerified()
        } else {
          val patched = patch?.let { (record, base) -> applyPatch(record, base, release, progress) }
          if (patched != null) method = "patch"
          val bundle = patched ?: download(release.url, "OTA bundle", progress)
          store.verifyBundle(release.sha256, release.size, bundle)
          onVerified()
          store.stageDownloadedBundle(release.sha256, release.version, release.size, bundle, release.assets)
        }
        report(null)
      } catch (e: Exception) {
        // The same bad file would come back on every check.
        if (e is HanzioOtaIntegrityException) store.rejectRelease(release.sha256)
        report(e.message ?: e.javaClass.simpleName)
        throw e
      }
    } finally {
      store.releaseDownload(release)
    }
  }

  /**
   * Looks for a fix after a crash, without JavaScript, because the app may not live long enough for
   * its own check. What it finds starts with the next launch.
   */
  fun recover() {
    val cfg = store.config ?: return
    val manifests = fetchManifests()
    if (manifests.verificationError.isNotEmpty()) return
    val state = store.currentSnapshot().state
    val action = HanzioOtaSelection.select(
      HanzioOtaSelection.Input(
        major = cfg.major,
        // Without a policy on the server this is the saved one, which is what an offline check uses too.
        minMajor = if (manifests.policyJson.isEmpty() && !manifests.offline) 0 else state.cachedMinMajor,
        activeSha256 = state.activeSha256,
        pinnedSha256 = state.pinnedSha256,
        allowDevMenu = cfg.allowDevMenu,
        installId = state.installId,
        blockedSha256s = store.blockedSha256s().toSet(),
        includedRelease = cfg.includedRelease,
      ),
      manifests.track,
    )
    when (action) {
      HanzioOtaAction.None -> {}
      HanzioOtaAction.RevertToEmbedded -> store.stageRevertToEmbedded()
      is HanzioOtaAction.Install -> store.verifiedRelease(action.sha256)?.let { install(it, afterCrash = true) }
    }
  }

  /** `null` when the patch is no good. Then the whole bundle is downloaded. */
  private fun applyPatch(
    patch: HanzioOtaPatchRecord,
    base: ByteArray,
    release: HanzioOtaVerifiedReleaseRecord,
    progress: Progress,
  ): ByteArray? =
    try {
      val bytes = download(patch.url, "OTA patch", progress)
      require(bytes.size == patch.size && HanzioOtaCrypto.sha256Hex(bytes) == patch.sha256) { "Damaged OTA patch" }
      HanzioOtaPatch.apply(base, bytes, release.size).also { store.verifyBundle(release.sha256, release.size, it) }
    } catch (_: Exception) {
      progress.total += release.size
      null
    }

  private fun download(url: String, what: String, progress: Progress): ByteArray {
    val response = fetch.get(url, DOWNLOAD_TIMEOUT_MS) { progress.add(it) }
    val body = response.body
    check(response.status == 200 && body != null) { "Failed to download $what (HTTP ${response.status})." }
    return body
  }

  private fun verifyTrack(cfg: HanzioOtaStampedConfig, channel: String, body: ByteArray, minRevision: Int) =
    HanzioOtaCrypto.verifyEnvelope(
      envelopeData = body,
      expectedKind = "track",
      // Preview keys count only on other channels, and only with the developer menu.
      trustedPublicKeys = store.trustedKeysForChannel(channel),
      expectedApp = cfg.app,
      expectedPlatform = cfg.platform,
      expectedChannel = channel,
      expectedFingerprint = cfg.fingerprint,
      expectedMajor = cfg.major,
      minRevision = minRevision,
    )

  private fun url(path: String): String {
    val cfg = checkNotNull(store.config)
    return "${cfg.baseUrl.trimEnd('/')}/${cfg.app}/${cfg.platform}/$path"
  }

  private fun tryGet(url: String): HanzioOtaResponse? =
    try {
      fetch.get(url, MANIFEST_TIMEOUT_MS) {}
    } catch (_: Exception) {
      null
    }

  private class Progress(private val onProgress: (Long, Long) -> Unit) {
    var total = 0L
    var downloaded = 0L
      private set
    private var reported = 0L

    fun add(bytes: Int) {
      downloaded += bytes
      // At most about a hundred calls into JavaScript.
      if (downloaded - reported < total / 100 && downloaded < total) return
      reported = downloaded
      onProgress(downloaded, maxOf(total, downloaded))
    }
  }

  companion object {
    private const val MANIFEST_TIMEOUT_MS = 15_000
    private const val DOWNLOAD_TIMEOUT_MS = 60_000

    fun parseReleases(track: JSONObject): List<HanzioOtaVerifiedReleaseRecord> =
      objects(track, "releases").mapNotNull { item ->
        val sha = item.optString("sha256", "")
        val version = item.optString("version", "")
        val size = item.optInt("size", 0)
        val url = item.optString("url", "")
        if (sha.isEmpty() || version.isEmpty() || size <= 0 || url.isEmpty()) return@mapNotNull null
        HanzioOtaVerifiedReleaseRecord(sha, version, size, url, parseAssets(item), parsePatches(item))
      }

    private fun parseAssets(release: JSONObject): List<HanzioOtaVerifiedAssetRecord> =
      objects(release, "assets").mapNotNull { entry ->
        val kind = entry.optString("kind", "")
        val name = entry.optString("name", "")
        val sha = entry.optString("sha256", "")
        val size = entry.optInt("size", 0)
        val url = entry.optString("url", "")
        val scale = if (entry.has("scale") && !entry.isNull("scale")) entry.optInt("scale", 1) else null
        if ((kind != "image" && kind != "font") || name.isEmpty() || sha.isEmpty() || size <= 0 || url.isEmpty()) {
          return@mapNotNull null
        }
        HanzioOtaVerifiedAssetRecord(kind, name, scale, sha, size, url)
      }

    private fun parsePatches(release: JSONObject): List<HanzioOtaPatchRecord> =
      objects(release, "patches").mapNotNull { entry ->
        val from = entry.optString("fromSha256", "")
        val sha = entry.optString("sha256", "")
        val size = entry.optInt("size", 0)
        val url = entry.optString("url", "")
        if (from.isEmpty() || sha.isEmpty() || size <= 0 || url.isEmpty()) return@mapNotNull null
        HanzioOtaPatchRecord(from, sha, size, url)
      }

    private fun objects(parent: JSONObject, key: String): List<JSONObject> {
      val list = parent.optJSONArray(key) ?: return emptyList()
      return (0 until list.length()).mapNotNull { list.optJSONObject(it) }
    }
  }
}

private object HanzioOtaHttp : HanzioOtaFetch {
  override fun get(url: String, readTimeoutMs: Int, onBytes: (Int) -> Unit): HanzioOtaResponse {
    val parsed = URL(url)
    require(parsed.protocol.equals("https", ignoreCase = true)) { "Refusing non-HTTPS OTA URL." }
    val conn = (parsed.openConnection() as HttpURLConnection).apply {
      connectTimeout = 15_000
      readTimeout = readTimeoutMs
    }
    try {
      val status = conn.responseCode
      if (status != 200) return HanzioOtaResponse(status, null)
      val out = ByteArrayOutputStream()
      val buffer = ByteArray(16 * 1024)
      conn.inputStream.use { input ->
        while (true) {
          val count = input.read(buffer)
          if (count < 0) break
          out.write(buffer, 0, count)
          onBytes(count)
        }
      }
      return HanzioOtaResponse(status, out.toByteArray())
    } finally {
      conn.disconnect()
    }
  }
}
