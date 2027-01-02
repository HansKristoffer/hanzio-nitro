package com.margelo.nitro.hanzio.ota.core

import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

const val HANZIO_OTA_EMBEDDED_TARGET = "__embedded__"

/** Launches in a row that a bundle which used to work may fail before it is rolled back. */
private const val MAX_FAILED_LAUNCHES = 5

/** How long an update is skipped after a download that wasn't the file the signed track names. */
private const val REJECTED_DOWNLOAD_MS = 24 * 60 * 60 * 1000L

/** How long an image or font that no update uses stays, so a broken download can go on where it was. */
private const val UNUSED_ASSET_MS = 24 * 60 * 60 * 1000L

/** A download isn't the file that the signed track names. */
class HanzioOtaIntegrityException(message: String) : IllegalArgumentException(message)

/** How the last download of an update went. */
data class HanzioOtaInstallReport(
  val sha256: String,
  val version: String,
  /** "staged" or "failed". */
  val outcome: String,
  /** "patch", "full", or "assets" when only images and fonts were missing. */
  val method: String,
  val afterCrash: Boolean,
  val downloadedBytes: Long,
  val durationMs: Long,
  val finishedAtMs: Long,
  val error: String?,
) {
  fun toJson(): JSONObject {
    val obj = JSONObject()
    obj.put("sha256", sha256)
    obj.put("version", version)
    obj.put("outcome", outcome)
    obj.put("method", method)
    obj.put("afterCrash", afterCrash)
    obj.put("downloadedBytes", downloadedBytes)
    obj.put("durationMs", durationMs)
    obj.put("finishedAtMs", finishedAtMs)
    if (error != null) obj.put("error", error)
    return obj
  }

  companion object {
    fun fromJson(obj: JSONObject): HanzioOtaInstallReport =
      HanzioOtaInstallReport(
        sha256 = obj.optString("sha256"),
        version = obj.optString("version"),
        outcome = obj.optString("outcome"),
        method = obj.optString("method"),
        afterCrash = obj.optBoolean("afterCrash"),
        downloadedBytes = obj.optLong("downloadedBytes"),
        durationMs = obj.optLong("durationMs"),
        finishedAtMs = obj.optLong("finishedAtMs"),
        error = if (obj.isNull("error")) null else obj.optString("error"),
      )
  }
}

data class HanzioOtaStampedConfig(
  val schema: Int = 1,
  val app: String,
  val baseUrl: String,
  val channel: String,
  val platform: String,
  val major: Int,
  val fingerprint: String,
  val buildId: String,
  val allowDevMenu: Boolean,
  val publicKeys: Map<String, String>,
  val previewPublicKeys: Map<String, String>? = null,
  val bootWatchdogMs: Int = 10_000,
  /** The release that is already in this build. */
  val includedRelease: String? = null,
  /** Names of the images and fonts inside this build, which NitroUI uses before those of an update. */
  val embeddedAssets: Set<String> = emptySet(),
) {
  companion object {
    fun fromJson(json: String): HanzioOtaStampedConfig? {
      return try {
        val obj = JSONObject(json)
        val schema = obj.optInt("schema", -1)
        val major = obj.optInt("major", 0)
        val fp = obj.optString("fingerprint", "")
        val pubObj = obj.optJSONObject("publicKeys") ?: return null
        if (schema != 1 || major < 1 || fp.isEmpty() || pubObj.length() == 0) return null

        val publicKeys = mutableMapOf<String, String>()
        val keys = pubObj.keys()
        while (keys.hasNext()) {
          val k = keys.next()
          publicKeys[k] = pubObj.getString(k)
        }

        val previewObj = obj.optJSONObject("previewPublicKeys")
        val previewKeys =
          if (previewObj != null && previewObj.length() > 0) {
            val map = mutableMapOf<String, String>()
            val pk = previewObj.keys()
            while (pk.hasNext()) {
              val k = pk.next()
              map[k] = previewObj.getString(k)
            }
            map
          } else {
            null
          }

        HanzioOtaStampedConfig(
          schema = schema,
          app = obj.getString("app"),
          baseUrl = obj.getString("baseUrl"),
          channel = obj.getString("channel"),
          platform = obj.getString("platform"),
          major = major,
          fingerprint = fp,
          buildId = obj.optString("buildId", ""),
          allowDevMenu = obj.optBoolean("allowDevMenu", false),
          publicKeys = publicKeys,
          previewPublicKeys = previewKeys,
          bootWatchdogMs = obj.optInt("bootWatchdogMs", 10_000),
          includedRelease = obj.optString("includedRelease", "").ifEmpty { null },
          embeddedAssets = obj.optJSONArray("embeddedAssets")
            ?.let { names -> (0 until names.length()).mapTo(mutableSetOf()) { names.getString(it) } }
            ?: emptySet(),
        )
      } catch (_: Exception) {
        null
      }
    }
  }
}

data class HanzioOtaPersistedState(
  var installId: String,
  var storedFingerprint: String,
  var storedBuildId: String,
  var activeSha256: String? = null,
  var activeVersion: String? = null,
  var lastKnownGoodSha256: String? = null,
  var lastKnownGoodVersion: String? = null,
  var stagedTargetSha256: String? = null,
  var stagedVersion: String? = null,
  var confirmed: Boolean = true,
  var unconfirmedForegroundBoots: Int = 0,
  var evaluatingInProgress: Boolean = false,
  /** Launches in a row of the active, confirmed bundle that ended before the app was running. */
  var failedLaunches: Int = 0,
  var blacklistedSha256s: MutableList<String> = mutableListOf(),
  var rolledBackSha256: String? = null,
  var rolledBackVersion: String? = null,
  var rolledBackReason: String? = null,
  var lastVerifiedPolicyRevision: Int = 0,
  var lastVerifiedTrackRevision: Int = 0,
  var cachedMinMajor: Int = 0,
  var cachedStoreUrl: String? = null,
  var channelOverride: String? = null,
  var pinnedSha256: String? = null,
  /** The app is starting, or has been on screen for less than half a minute. */
  var sessionOpen: Boolean = false,
  /** Processes in a row that died while `sessionOpen`. */
  var earlyCrashes: Int = 0,
  /** When each update was rejected, in ms since 1970. */
  var rejectedDownloads: Map<String, Long> = emptyMap(),
  var lastInstall: HanzioOtaInstallReport? = null,
) {
  fun toJsonString(): String {
    val obj = JSONObject()
    obj.put("installId", installId)
    obj.put("storedFingerprint", storedFingerprint)
    obj.put("storedBuildId", storedBuildId)
    putNullable(obj, "activeSha256", activeSha256)
    putNullable(obj, "activeVersion", activeVersion)
    putNullable(obj, "lastKnownGoodSha256", lastKnownGoodSha256)
    putNullable(obj, "lastKnownGoodVersion", lastKnownGoodVersion)
    putNullable(obj, "stagedTargetSha256", stagedTargetSha256)
    putNullable(obj, "stagedVersion", stagedVersion)
    obj.put("confirmed", confirmed)
    obj.put("unconfirmedForegroundBoots", unconfirmedForegroundBoots)
    obj.put("evaluatingInProgress", evaluatingInProgress)
    obj.put("failedLaunches", failedLaunches)
    obj.put("blacklistedSha256s", JSONArray(blacklistedSha256s))
    putNullable(obj, "rolledBackSha256", rolledBackSha256)
    putNullable(obj, "rolledBackVersion", rolledBackVersion)
    putNullable(obj, "rolledBackReason", rolledBackReason)
    obj.put("lastVerifiedPolicyRevision", lastVerifiedPolicyRevision)
    obj.put("lastVerifiedTrackRevision", lastVerifiedTrackRevision)
    obj.put("cachedMinMajor", cachedMinMajor)
    putNullable(obj, "cachedStoreUrl", cachedStoreUrl)
    putNullable(obj, "channelOverride", channelOverride)
    putNullable(obj, "pinnedSha256", pinnedSha256)
    obj.put("sessionOpen", sessionOpen)
    obj.put("earlyCrashes", earlyCrashes)
    obj.put("rejectedDownloads", JSONObject(rejectedDownloads))
    lastInstall?.let { obj.put("lastInstall", it.toJson()) }
    return obj.toString()
  }

  companion object {
    private fun putNullable(obj: JSONObject, key: String, value: String?) {
      if (value != null) obj.put(key, value) else obj.put(key, JSONObject.NULL)
    }

    private fun optNullableString(obj: JSONObject, key: String): String? {
      if (!obj.has(key) || obj.isNull(key)) return null
      return obj.optString(key, "").ifEmpty { null }
    }

    fun initial(fingerprint: String, buildId: String): HanzioOtaPersistedState =
      HanzioOtaPersistedState(
        installId = UUID.randomUUID().toString().lowercase(),
        storedFingerprint = fingerprint,
        storedBuildId = buildId,
      )

    fun fromJson(json: String): HanzioOtaPersistedState {
      val obj = JSONObject(json)
      val bl = mutableListOf<String>()
      val arr = obj.optJSONArray("blacklistedSha256s")
      if (arr != null) {
        for (i in 0 until arr.length()) {
          val item = arr.optString(i, "")
          if (item.isNotEmpty()) bl.add(item)
        }
      }
      val rejected = obj.optJSONObject("rejectedDownloads")
      return HanzioOtaPersistedState(
        installId = obj.getString("installId"),
        storedFingerprint = obj.optString("storedFingerprint", ""),
        storedBuildId = obj.optString("storedBuildId", ""),
        activeSha256 = optNullableString(obj, "activeSha256"),
        activeVersion = optNullableString(obj, "activeVersion"),
        lastKnownGoodSha256 = optNullableString(obj, "lastKnownGoodSha256"),
        lastKnownGoodVersion = optNullableString(obj, "lastKnownGoodVersion"),
        stagedTargetSha256 = optNullableString(obj, "stagedTargetSha256"),
        stagedVersion = optNullableString(obj, "stagedVersion"),
        confirmed = obj.optBoolean("confirmed", true),
        unconfirmedForegroundBoots = obj.optInt("unconfirmedForegroundBoots", 0),
        evaluatingInProgress = obj.optBoolean("evaluatingInProgress", false),
        failedLaunches = obj.optInt("failedLaunches", 0),
        blacklistedSha256s = bl,
        rolledBackSha256 = optNullableString(obj, "rolledBackSha256"),
        rolledBackVersion = optNullableString(obj, "rolledBackVersion"),
        rolledBackReason = optNullableString(obj, "rolledBackReason"),
        lastVerifiedPolicyRevision = obj.optInt("lastVerifiedPolicyRevision", 0),
        lastVerifiedTrackRevision = obj.optInt("lastVerifiedTrackRevision", 0),
        cachedMinMajor = obj.optInt("cachedMinMajor", 0),
        cachedStoreUrl = optNullableString(obj, "cachedStoreUrl"),
        channelOverride = optNullableString(obj, "channelOverride"),
        pinnedSha256 = optNullableString(obj, "pinnedSha256"),
        sessionOpen = obj.optBoolean("sessionOpen", false),
        earlyCrashes = obj.optInt("earlyCrashes", 0),
        rejectedDownloads = rejected?.keys()?.asSequence()?.associateWith { rejected.optLong(it) } ?: emptyMap(),
        lastInstall = obj.optJSONObject("lastInstall")?.let { HanzioOtaInstallReport.fromJson(it) },
      )
    }
  }
}

data class HanzioOtaLaunchSelection(
  val bundleFile: File?,
  val launchStatus: String,
  val activeSha256: String?,
)

data class HanzioOtaVerifiedAssetRecord(
  val kind: String,
  val name: String,
  val scale: Int? = null,
  val sha256: String,
  val size: Int,
  val url: String,
)

data class HanzioOtaStoredAssetEntry(
  val kind: String,
  val name: String,
  val scale: Int? = null,
  val sha256: String,
)

data class HanzioOtaResolvedImageAsset(
  val file: File,
  val scale: Int,
)

/** Immutable, thread-safe lookup table for one OTA release's bitmap images and fonts on disk. */
class HanzioOtaAssetIndex(
  private val images: Map<String, Map<Int, File>>,
  private val fonts: Map<String, File>,
) {
  val isEmpty: Boolean
    get() = images.isEmpty() && fonts.isEmpty()

  fun hasImage(name: String): Boolean = !images[name].isNullOrEmpty()

  fun resolveImage(name: String, displayScale: Int): HanzioOtaResolvedImageAsset? {
    val variants = images[name] ?: return null
    if (variants.isEmpty()) return null
    val order =
      when {
        displayScale >= 3 -> intArrayOf(3, 2, 1)
        displayScale == 2 -> intArrayOf(2, 1, 3)
        else -> intArrayOf(1, 2, 3)
      }
    for (scale in order) {
      val file = variants[scale]
      if (file != null) return HanzioOtaResolvedImageAsset(file, scale)
    }
    val fallback = variants.entries.minByOrNull { it.key } ?: return null
    return HanzioOtaResolvedImageAsset(fallback.value, fallback.key)
  }

  fun resolveFont(name: String): File? = fonts[name]
}

/** Turns the bundle `fromSha256` into the one of the release. */
data class HanzioOtaPatchRecord(
  val fromSha256: String,
  val sha256: String,
  val size: Int,
  val url: String,
  /** The patch itself, when the signed track already has it. */
  val data: ByteArray? = null,
)

data class HanzioOtaVerifiedReleaseRecord(
  val sha256: String,
  val version: String,
  val size: Int,
  val url: String,
  val assets: List<HanzioOtaVerifiedAssetRecord> = emptyList(),
  val patches: List<HanzioOtaPatchRecord> = emptyList(),
)

data class HanzioOtaSnapshot(
  val state: HanzioOtaPersistedState,
  val launchStatus: String,
  val disabled: Boolean,
)

class HanzioOtaStore(
  val baseDirectory: File,
  val config: HanzioOtaStampedConfig?,
  private val now: () -> Long = System::currentTimeMillis,
) {
  private val lock = Any()
  private var state: HanzioOtaPersistedState =
    HanzioOtaPersistedState.initial(config?.fingerprint ?: "", config?.buildId ?: "")
  private var stateLoadUnreadable = false
  private var launchStatus: String = "disabled"
  private var countedCurrentRuntimeLaunch = false
  /** The active bundle waits for a reload. Until then, reports come from the one before it. */
  private var reloadPending = false
  private var pendingRollbackLaunch = false
  private var heldSha256: String? = null
  /** Updates that are downloading. Nothing on disk names their files yet, so cleaning up asks here. */
  private val downloads = mutableListOf<HanzioOtaVerifiedReleaseRecord>()
  private val verifiedReleasesBySha = mutableMapOf<String, HanzioOtaVerifiedReleaseRecord>()

  /** Reads the bundle inside the app, which patches can start from too. */
  @Volatile var embeddedBundle: (() -> ByteArray)? = null

  val stateFile: File = File(baseDirectory, "state.json")
  val assetsDirectory: File = File(baseDirectory, "assets")

  companion object {
    private val CHANNEL_REGEX = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")

    fun isValidChannel(channel: String): Boolean = CHANNEL_REGEX.matches(channel)
  }

  init {
    baseDirectory.mkdirs()
    if (config == null) {
      launchStatus = "disabled"
    } else {
      if (stateFile.exists()) {
        val rawText =
          try {
            stateFile.readText(Charsets.UTF_8)
          } catch (_: Exception) {
            stateLoadUnreadable = true
            launchStatus = "embedded"
            null
          }
        if (rawText != null) {
          try {
            state = HanzioOtaPersistedState.fromJson(rawText)
          } catch (_: Exception) {
            val recovered = HanzioOtaPersistedState.initial(config.fingerprint, config.buildId)
            try {
              val obj = JSONObject(rawText)
              val existingId = obj.optString("installId", "")
              if (existingId.isNotEmpty()) recovered.installId = existingId
            } catch (_: Exception) {}
            state = recovered
            persistLocked()
          }
          launchStatus = if (state.activeSha256 == null) "embedded" else "ok"
          if (state.sessionOpen) {
            state.sessionOpen = false
            state.earlyCrashes += 1
            persistLocked()
          }
          reconcileBinaryIdentityLocked(config)
        }
      } else {
        launchStatus = "embedded"
        persistLocked()
      }
    }
  }

  fun bundlesDirectory(fingerprint: String): File = File(File(baseDirectory, "bundles"), fingerprint)

  fun bundleFile(fingerprint: String, sha256: String): File =
    File(bundlesDirectory(fingerprint), "$sha256.hbc")

  fun bundleAssetsIndexFile(fingerprint: String, sha256: String): File =
    File(bundlesDirectory(fingerprint), "$sha256.assets.json")

  fun assetFile(sha256: String): File = File(assetsDirectory, sha256)

  val effectiveChannel: String
    get() = synchronized(lock) {
      val cfg = config ?: return ""
      if (cfg.allowDevMenu && !state.channelOverride.isNullOrEmpty()) {
        state.channelOverride!!
      } else {
        cfg.channel
      }
    }

  fun trustedKeysForChannel(channel: String): Map<String, String> {
    val cfg = config ?: return emptyMap()
    if (cfg.allowDevMenu && channel != cfg.channel && cfg.previewPublicKeys != null) {
      return cfg.publicKeys + cfg.previewPublicKeys
    }
    return cfg.publicKeys
  }

  fun trustedKeysForDevIndex(): Map<String, String> {
    val cfg = config ?: return emptyMap()
    if (!cfg.allowDevMenu) return emptyMap()
    return if (cfg.previewPublicKeys != null) cfg.publicKeys + cfg.previewPublicKeys else cfg.publicKeys
  }

  fun currentSnapshot(): HanzioOtaSnapshot = synchronized(lock) {
    HanzioOtaSnapshot(
      state = state.copy(blacklistedSha256s = state.blacklistedSha256s.toMutableList()),
      launchStatus = launchStatus,
      disabled = config == null,
    )
  }

  /**
   * How many processes in a row died soon after they started, when going back to an older update
   * doesn't solve it. The update was fine before, or it is the store build itself, so only a newer
   * update can help.
   */
  val crashesToRecoverFrom: Int
    get() = synchronized(lock) {
      if (config == null || stateLoadUnreadable || !state.confirmed || state.stagedTargetSha256 != null) 0
      else state.earlyCrashes
    }

  /** With `opensSession`, a process that dies before `endSession()` counts as an early crash. */
  fun selectBundleForLaunch(opensSession: Boolean = false): HanzioOtaLaunchSelection = synchronized(lock) {
    val wasOpen = state.sessionOpen
    if (opensSession && config != null && !stateLoadUnreadable) state.sessionOpen = true
    val selection = selectBundleLocked()
    // Every other launch is saved already.
    if (state.sessionOpen != wasOpen && selection.activeSha256 == null) persistLocked()
    return selection
  }

  /** The app runs for a while, or the user left it, so this process didn't crash early. */
  fun endSession(): Unit = synchronized(lock) {
    if (config == null || stateLoadUnreadable || (!state.sessionOpen && state.earlyCrashes == 0)) return
    state.sessionOpen = false
    state.earlyCrashes = 0
    persistLocked()
  }

  /**
   * The running version broke in the background, where nobody sees it and an app can't do everything.
   * That says little about the update, so it may start again once the app is visible, but only once.
   */
  fun holdForReload(): Boolean = synchronized(lock) {
    if (config == null || stateLoadUnreadable || reloadPending) return false
    if (state.activeSha256 == null || state.confirmed || state.activeSha256 == heldSha256) return false
    heldSha256 = state.activeSha256
    reloadPending = true
    state.evaluatingInProgress = false
    persistLocked()
    return true
  }

  private fun selectBundleLocked(): HanzioOtaLaunchSelection {
    val cfg = config
    if (cfg == null) {
      launchStatus = "disabled"
      return HanzioOtaLaunchSelection(null, "disabled", null)
    }
    if (stateLoadUnreadable) {
      launchStatus = "embedded"
      return HanzioOtaLaunchSelection(null, "embedded", null)
    }

    countedCurrentRuntimeLaunch = false
    reloadPending = false
    var rolledBackThisLaunch = pendingRollbackLaunch
    pendingRollbackLaunch = false

    // 1. Promote staged target on cold start.
    val staged = state.stagedTargetSha256
    if (staged != null) {
      rolledBackThisLaunch = false
      state.rolledBackSha256 = null
      state.rolledBackVersion = null
      state.rolledBackReason = null
      promoteStagedLocked(staged)
      persistLocked()
      if (state.activeSha256 == null) {
        launchStatus = "embedded"
        return HanzioOtaLaunchSelection(null, "embedded", null)
      }
    }

    // 2. Check for a crash loop or an interrupted evaluation BEFORE evaluating.
    val active = state.activeSha256
    if (active != null) {
      if (state.confirmed && state.evaluatingInProgress) state.failedLaunches += 1
      val file = bundleFile(cfg.fingerprint, active)
      val missingFile = !file.isFile
      val isBlacklisted = state.blacklistedSha256s.contains(active)
      val evalDied = !state.confirmed && state.evaluatingInProgress
      val exceededThreshold = !state.confirmed && state.unconfirmedForegroundBoots >= 2
      val keepsFailing = state.failedLaunches >= MAX_FAILED_LAUNCHES
      if (missingFile || isBlacklisted || evalDied || exceededThreshold || keepsFailing) {
        val reason =
          when {
            missingFile -> "missing_bundle"
            isBlacklisted -> "blacklisted"
            evalDied -> "eval_crash"
            exceededThreshold -> "unconfirmed_boot_limit"
            else -> "crash_loop"
          }
        applyRollbackLocked(active, cfg, reason)
        rolledBackThisLaunch = true
      }
    }

    // 3. Save that this bundle is starting. When that fails, for example on a phone without free space,
    // a crash would be forgotten and a broken update would start again every time.
    if (state.activeSha256 != null) {
      state.evaluatingInProgress = true
      if (!persistLocked() && !state.confirmed) activateLastKnownGoodLocked(cfg)
    }

    // 4. Return active file or null for embedded APK asset.
    val nextActive = state.activeSha256
    if (nextActive != null) {
      val file = bundleFile(cfg.fingerprint, nextActive)
      if (file.isFile) {
        launchStatus = if (rolledBackThisLaunch) "rolled_back" else "ok"
        return HanzioOtaLaunchSelection(file, launchStatus, nextActive)
      }
      state.activeSha256 = null
      state.activeVersion = null
      state.evaluatingInProgress = false
      persistLocked()
    }

    launchStatus = if (rolledBackThisLaunch) "rolled_back" else "embedded"
    return HanzioOtaLaunchSelection(null, launchStatus, null)
  }

  fun markEvaluationSucceeded() = synchronized(lock) {
    if (config == null || stateLoadUnreadable) return
    if (state.evaluatingInProgress) {
      state.evaluatingInProgress = false
      persistLocked()
    }
  }

  /** Counts a launch the user can see. Returns `true` when the watchdog has to guard a new bundle. */
  fun recordForegroundMount(): Boolean = synchronized(lock) {
    if (config == null || stateLoadUnreadable || reloadPending) return false
    if (state.activeSha256 == null) return false
    if (!countedCurrentRuntimeLaunch) {
      countedCurrentRuntimeLaunch = true
      if (state.confirmed) state.failedLaunches += 1 else state.unconfirmedForegroundBoots += 1
      persistLocked()
    }
    return !state.confirmed
  }

  /** The user left a running app, so this launch did not crash even if `markReady` never came. */
  fun markLeftForeground(): Unit = synchronized(lock) {
    endSession()
    if (config == null || stateLoadUnreadable || state.failedLaunches == 0) return
    state.failedLaunches = 0
    persistLocked()
  }

  fun triggerRollback(onlyIfUnconfirmed: Boolean, reason: String? = null): Boolean = synchronized(lock) {
    val cfg = config ?: return false
    if (stateLoadUnreadable) return false
    val active = state.activeSha256 ?: return false
    if (onlyIfUnconfirmed && (state.confirmed || reloadPending)) return false
    reloadPending = true
    pendingRollbackLaunch = true
    applyRollbackLocked(active, cfg, reason)
    return true
  }

  fun markReady() = synchronized(lock) {
    val cfg = config ?: return
    if (stateLoadUnreadable || reloadPending) return
    val active = state.activeSha256 ?: return
    state.confirmed = true
    state.lastKnownGoodSha256 = active
    state.lastKnownGoodVersion = state.activeVersion
    state.unconfirmedForegroundBoots = 0
    state.evaluatingInProgress = false
    state.failedLaunches = 0
    if (launchStatus != "rolled_back") {
      launchStatus = "ok"
    }
    // Until this is saved, the state on disk can still need a bundle that this one no longer knows.
    if (persistLocked()) pruneBundlesLocked(cfg.fingerprint)
  }

  fun recordVerifiedPolicy(revision: Int, minMajor: Int?, storeUrl: String?): Unit = synchronized(lock) {
    if (config == null || stateLoadUnreadable) return
    val before = state.copy()
    state.lastVerifiedPolicyRevision = maxOf(revision, state.lastVerifiedPolicyRevision)
    state.cachedMinMajor = minMajor ?: 0
    state.cachedStoreUrl = storeUrl
    // Most checks find nothing new, and a write makes the app wait.
    if (state != before) persistLocked()
  }

  fun recordVerifiedTrack(revision: Int, releases: List<HanzioOtaVerifiedReleaseRecord>): Unit = synchronized(lock) {
    if (config == null || stateLoadUnreadable) return
    verifiedReleasesBySha.clear()
    for (rel in releases) {
      verifiedReleasesBySha[rel.sha256] = rel
    }
    if (revision > state.lastVerifiedTrackRevision) {
      state.lastVerifiedTrackRevision = revision
      persistLocked()
    }
  }

  fun verifiedRelease(sha256: String): HanzioOtaVerifiedReleaseRecord? = synchronized(lock) {
    verifiedReleasesBySha[sha256]
  }

  /** Keeps the files of this update until `releaseDownload`, also while the running one cleans up. */
  fun protectDownload(release: HanzioOtaVerifiedReleaseRecord): Unit = synchronized(lock) {
    downloads.add(release)
  }

  fun releaseDownload(release: HanzioOtaVerifiedReleaseRecord): Unit = synchronized(lock) {
    downloads.remove(release)
  }

  /** Skips this update for a day, because its download wasn't the signed file. */
  fun rejectRelease(sha256: String): Unit = synchronized(lock) {
    if (config == null || stateLoadUnreadable) return
    state.rejectedDownloads = activeRejectionsLocked() + (sha256 to now())
    persistLocked()
  }

  /** The updates this phone must not install: they crashed, or their download was wrong today. */
  fun blockedSha256s(): List<String> = synchronized(lock) {
    (state.blacklistedSha256s + activeRejectionsLocked().keys).distinct()
  }

  private fun activeRejectionsLocked(): Map<String, Long> =
    state.rejectedDownloads.filterValues { now() - it in 0 until REJECTED_DOWNLOAD_MS }

  fun recordInstall(report: HanzioOtaInstallReport): Unit = synchronized(lock) {
    if (config == null || stateLoadUnreadable) return
    state.lastInstall = report
    persistLocked()
  }

  /** The bytes of a bundle on this phone, or `null` when it isn't there or is damaged. */
  fun readBundle(sha256: String): ByteArray? = synchronized(lock) {
    val cfg = config ?: return null
    val file = bundleFile(cfg.fingerprint, sha256)
    if (!file.isFile) return null
    return file.readBytes().takeIf { HanzioOtaCrypto.sha256Hex(it) == sha256 }
  }

  /** The smallest patch for a bundle that this phone has, with the bytes it applies to. */
  fun findPatchBase(release: HanzioOtaVerifiedReleaseRecord): Pair<HanzioOtaPatchRecord, ByteArray>? {
    val patches = release.patches.filter { it.size < release.size }.sortedBy { it.size }
    if (patches.isEmpty()) return null
    val embedded = try { embeddedBundle?.invoke() } catch (_: Exception) { null }
    val embeddedSha256 = embedded?.let { HanzioOtaCrypto.sha256Hex(it) }
    for (patch in patches) {
      val base = if (patch.fromSha256 == embeddedSha256) embedded else readBundle(patch.fromSha256)
      if (base != null) return patch to base
    }
    return null
  }

  fun verifyBundle(sha256: String, expectedSize: Int, data: ByteArray) {
    if (data.size != expectedSize || expectedSize <= 0) {
      throw HanzioOtaIntegrityException("Downloaded bundle size mismatch")
    }
    if (HanzioOtaCrypto.sha256Hex(data) != sha256) {
      throw HanzioOtaIntegrityException("Downloaded bundle SHA-256 mismatch")
    }
  }

  /** Saves a bundle whose images and fonts are already here, and stages it for the next launch. */
  fun stageDownloadedBundle(
    sha256: String,
    version: String,
    expectedSize: Int,
    data: ByteArray,
    assets: List<HanzioOtaVerifiedAssetRecord> = emptyList(),
  ) {
    verifyBundle(sha256, expectedSize, data)
    synchronized(lock) {
      val cfg = config ?: return
      if (stateLoadUnreadable) return
      check(assets.all { assetFile(it.sha256).length() == it.size.toLong() }) { "Files of this OTA update are missing" }
      val dir = bundlesDirectory(cfg.fingerprint)
      dir.mkdirs()
      writeAssetIndexLocked(cfg.fingerprint, sha256, assets)
      val tmp = File(dir, ".tmp-${UUID.randomUUID()}.hbc")
      val dst = bundleFile(cfg.fingerprint, sha256)
      try {
        FileOutputStream(tmp).use { fos ->
          fos.write(data)
          fos.fd.sync()
        }
        if (dst.exists()) dst.delete()
        check(tmp.renameTo(dst)) { "Failed to move downloaded OTA bundle into place" }
      } finally {
        tmp.delete() // half a file would keep a full phone full
      }
      stageLocked(sha256, version)
    }
  }

  /** Returns `true` when an OTA asset file already exists on disk and matches its expected size and SHA-256. */
  fun hasValidAsset(sha256: String, expectedSize: Int): Boolean {
    if (expectedSize <= 0) return false
    val file = assetFile(sha256)
    if (!file.isFile || file.length() != expectedSize.toLong()) return false
    return HanzioOtaCrypto.sha256Hex(file.readBytes()) == sha256
  }

  /** Verifies size & SHA-256 of downloaded OTA asset bytes and writes them atomically to `<baseDir>/assets/<sha256>`. */
  fun saveDownloadedAsset(sha256: String, expectedSize: Int, data: ByteArray) {
    if (data.size != expectedSize || expectedSize <= 0) {
      throw HanzioOtaIntegrityException("Downloaded OTA asset size mismatch")
    }
    if (HanzioOtaCrypto.sha256Hex(data) != sha256) {
      throw HanzioOtaIntegrityException("Downloaded OTA asset SHA-256 mismatch")
    }
    if (config == null || synchronized(lock) { stateLoadUnreadable }) return
    assetsDirectory.mkdirs()
    val tmp = File(assetsDirectory, ".tmp-${UUID.randomUUID()}")
    try {
      // Writing takes a while, and the app needs the lock too.
      FileOutputStream(tmp).use { fos ->
        fos.write(data)
        fos.fd.sync()
      }
      synchronized(lock) {
        check(tmp.renameTo(assetFile(sha256))) { "Failed to move downloaded OTA asset into place" }
      }
    } finally {
      tmp.delete()
    }
  }

  /** Writes the asset index for a bundle atomically so NitroUI can resolve its bitmap images and fonts on boot. */
  private fun writeAssetIndexLocked(
    fingerprint: String,
    bundleSha256: String,
    assets: List<HanzioOtaVerifiedAssetRecord>,
  ) {
    val dst = bundleAssetsIndexFile(fingerprint, bundleSha256)
    if (assets.isEmpty()) {
      dst.delete()
      return
    }
    val dir = bundlesDirectory(fingerprint)
    dir.mkdirs()
    val arr = JSONArray()
    for (asset in assets) {
      val obj = JSONObject()
      obj.put("kind", asset.kind)
      obj.put("name", asset.name)
      if (asset.scale != null) obj.put("scale", asset.scale)
      obj.put("sha256", asset.sha256)
      arr.put(obj)
    }
    val tmp = File(dir, ".tmp-assets-${UUID.randomUUID()}.json")
    try {
      FileOutputStream(tmp).use { fos ->
        fos.write(arr.toString().toByteArray(Charsets.UTF_8))
        fos.fd.sync()
      }
      if (dst.exists()) dst.delete()
      check(tmp.renameTo(dst)) { "Failed to write OTA asset index" }
    } finally {
      tmp.delete()
    }
  }

  /** Builds a thread-safe asset lookup table for the given active bundle SHA-256, or `null` if it has no OTA assets. */
  fun assetIndex(bundleSha256: String): HanzioOtaAssetIndex? {
    val indexFile = synchronized(lock) {
      val cfg = config ?: return null
      bundleAssetsIndexFile(cfg.fingerprint, bundleSha256)
    }
    if (!indexFile.isFile) return null
    val entries = parseStoredAssetIndex(indexFile)
    if (entries.isEmpty()) return null

    val images = mutableMapOf<String, MutableMap<Int, File>>()
    val fonts = mutableMapOf<String, File>()
    for (entry in entries) {
      val file = assetFile(entry.sha256)
      if (!file.isFile) continue
      if (entry.kind == "font") {
        fonts[entry.name] = file
      } else if (entry.kind == "image") {
        val scale = (entry.scale ?: 1).coerceIn(1, 3)
        images.getOrPut(entry.name) { mutableMapOf() }[scale] = file
      }
    }
    val index = HanzioOtaAssetIndex(images, fonts)
    return if (index.isEmpty) null else index
  }

  private fun parseStoredAssetIndex(indexFile: File): List<HanzioOtaStoredAssetEntry> {
    return try {
      val arr = JSONArray(indexFile.readText(Charsets.UTF_8))
      val out = mutableListOf<HanzioOtaStoredAssetEntry>()
      for (i in 0 until arr.length()) {
        val obj = arr.optJSONObject(i) ?: continue
        val kind = obj.optString("kind", "")
        val name = obj.optString("name", "")
        val sha = obj.optString("sha256", "")
        val scale = if (obj.has("scale") && !obj.isNull("scale")) obj.optInt("scale", 1) else null
        if (kind.isNotEmpty() && name.isNotEmpty() && sha.isNotEmpty()) {
          out.add(HanzioOtaStoredAssetEntry(kind, name, scale, sha))
        }
      }
      out
    } catch (_: Exception) {
      emptyList()
    }
  }

  /** Stages a bundle that is already on disk (along with all required OTA assets). Returns `false` when anything needs downloading. */
  fun stageExistingBundle(
    sha256: String,
    version: String,
    requiredAssets: List<HanzioOtaVerifiedAssetRecord> = emptyList(),
  ): Boolean = synchronized(lock) {
    val cfg = config ?: return false
    if (stateLoadUnreadable) return false
    val file = bundleFile(cfg.fingerprint, sha256)
    if (!file.isFile || HanzioOtaCrypto.sha256Hex(file.readBytes()) != sha256) return false
    for (asset in requiredAssets) {
      val assetF = assetFile(asset.sha256)
      if (!assetF.isFile || assetF.length() != asset.size.toLong()) return false
      if (HanzioOtaCrypto.sha256Hex(assetF.readBytes()) != asset.sha256) return false
    }
    writeAssetIndexLocked(cfg.fingerprint, sha256, requiredAssets)
    stageLocked(sha256, version)
    return true
  }

  fun stageRevertToEmbedded(): Unit = synchronized(lock) {
    if (config == null || stateLoadUnreadable) return
    state.stagedTargetSha256 = HANZIO_OTA_EMBEDDED_TARGET
    state.stagedVersion = null
    persistLocked()
  }

  fun clearStagedTarget(): Unit = synchronized(lock) {
    if (config == null || stateLoadUnreadable || state.stagedTargetSha256 == null) return
    clearStagedLocked()
    persistLocked()
  }

  fun promoteStagedForReload(): Boolean = synchronized(lock) {
    if (config == null || stateLoadUnreadable) return false
    val staged = state.stagedTargetSha256 ?: return false
    reloadPending = true
    pendingRollbackLaunch = false
    state.rolledBackSha256 = null
    state.rolledBackVersion = null
    state.rolledBackReason = null
    promoteStagedLocked(staged)
    launchStatus = if (state.activeSha256 == null) "embedded" else "ok"
    persistLocked()
    return true
  }

  fun applyDevChannelSwitch(channel: String, pinnedSha256: String?): Unit = synchronized(lock) {
    val cfg = config
    if (cfg == null || !cfg.allowDevMenu) {
      throw IllegalStateException("Dev menu is disabled on this build")
    }
    if (!isValidChannel(channel)) {
      throw IllegalArgumentException("Invalid OTA channel name: $channel")
    }
    if (stateLoadUnreadable) return
    val current = state.channelOverride ?: cfg.channel
    if (channel != current) {
      state.lastKnownGoodSha256 = null
      state.lastKnownGoodVersion = null
      state.blacklistedSha256s.clear()
      state.rejectedDownloads = emptyMap()
      state.lastVerifiedTrackRevision = 0
      state.lastVerifiedPolicyRevision = 0
      state.channelOverride = if (channel == cfg.channel) null else channel
    } else if (pinnedSha256 != null && pinnedSha256 != HANZIO_OTA_EMBEDDED_TARGET) {
      state.blacklistedSha256s.removeAll { it == pinnedSha256 }
    }
    state.pinnedSha256 = pinnedSha256
    persistLocked()
  }

  fun resetDevTarget(): Boolean = synchronized(lock) {
    val cfg = config
    if (cfg == null || !cfg.allowDevMenu || stateLoadUnreadable) return false
    pendingRollbackLaunch = false
    state.channelOverride = null
    state.pinnedSha256 = null
    state.lastKnownGoodSha256 = null
    state.lastKnownGoodVersion = null
    state.blacklistedSha256s.clear()
    state.rolledBackSha256 = null
    state.rolledBackVersion = null
    state.rolledBackReason = null
    state.lastVerifiedTrackRevision = 0
    state.lastVerifiedPolicyRevision = 0
    state.stagedTargetSha256 = HANZIO_OTA_EMBEDDED_TARGET
    state.stagedVersion = null
    launchStatus = "embedded"
    persistLocked()
    return true
  }

  private fun reconcileBinaryIdentityLocked(cfg: HanzioOtaStampedConfig) {
    if (state.storedFingerprint != cfg.fingerprint) {
      val bundlesRoot = File(baseDirectory, "bundles")
      bundlesRoot.listFiles()?.forEach { child ->
        if (child.name != cfg.fingerprint) child.deleteRecursively()
      }
      state.storedFingerprint = cfg.fingerprint
      state.channelOverride = null
      state.pinnedSha256 = null
      state.lastVerifiedTrackRevision = 0
    } else if (state.storedBuildId == cfg.buildId) {
      return
    }

    // A new native build starts from its own bundle, even with the same fingerprint.
    state.storedBuildId = cfg.buildId
    activateLocked(null, null, confirmed = true)
    clearStagedLocked()
    state.lastKnownGoodSha256 = null
    state.lastKnownGoodVersion = null
    state.blacklistedSha256s.clear()
    state.rejectedDownloads = emptyMap()
    state.rolledBackSha256 = null
    state.rolledBackVersion = null
    state.rolledBackReason = null
    launchStatus = "embedded"
    persistLocked()
    pruneUnreferencedAssetsLocked()
  }

  /** Every switch of the active bundle goes through here, so no counter outlives its bundle. */
  private fun activateLocked(sha256: String?, version: String?, confirmed: Boolean) {
    state.activeSha256 = sha256
    state.activeVersion = version
    state.confirmed = confirmed
    state.unconfirmedForegroundBoots = 0
    state.evaluatingInProgress = false
    state.failedLaunches = 0
    state.earlyCrashes = 0
  }

  private fun stageLocked(sha256: String, version: String) {
    state.rejectedDownloads = state.rejectedDownloads - sha256
    state.stagedTargetSha256 = sha256
    state.stagedVersion = version
    if (!persistLocked()) {
      clearStagedLocked()
      throw IllegalStateException("Could not save the OTA update on this device")
    }
  }

  private fun promoteStagedLocked(staged: String) {
    if (staged == HANZIO_OTA_EMBEDDED_TARGET) {
      activateLocked(null, null, confirmed = true)
      // The updates before this were withdrawn, so a rollback must not bring one back.
      state.lastKnownGoodSha256 = null
      state.lastKnownGoodVersion = null
    } else {
      activateLocked(staged, state.stagedVersion, confirmed = false)
    }
    clearStagedLocked()
  }

  private fun clearStagedLocked() {
    state.stagedTargetSha256 = null
    state.stagedVersion = null
  }

  private fun applyRollbackLocked(failedSha256: String, cfg: HanzioOtaStampedConfig, reason: String? = null) {
    if (!state.blacklistedSha256s.contains(failedSha256)) {
      state.blacklistedSha256s.add(failedSha256)
    }
    if (state.pinnedSha256 == failedSha256) {
      state.pinnedSha256 = null
    }
    state.rolledBackSha256 = failedSha256
    state.rolledBackVersion = state.activeVersion
    val trimmed = reason?.trim()
    state.rolledBackReason = if (!trimmed.isNullOrEmpty()) trimmed.take(512) else null

    activateLastKnownGoodLocked(cfg)
    launchStatus = "rolled_back"
    persistLocked()
  }

  /** The update that worked before, or the bundle inside the app. */
  private fun activateLastKnownGoodLocked(cfg: HanzioOtaStampedConfig) {
    val lkg = state.lastKnownGoodSha256
    if (lkg != null && !state.blacklistedSha256s.contains(lkg) && bundleFile(cfg.fingerprint, lkg).isFile) {
      activateLocked(lkg, state.lastKnownGoodVersion, confirmed = true)
    } else {
      activateLocked(null, null, confirmed = true)
    }
  }

  private fun pruneBundlesLocked(fingerprint: String) {
    val dir = bundlesDirectory(fingerprint)
    val keep = mutableSetOf<String>()
    for (sha in listOfNotNull(state.activeSha256, state.lastKnownGoodSha256, state.stagedTargetSha256) + downloads.map { it.sha256 }) {
      if (sha != HANZIO_OTA_EMBEDDED_TARGET) {
        keep.add("$sha.hbc")
        keep.add("$sha.assets.json")
      }
    }
    dir.listFiles()?.forEach { child ->
      if (!keep.contains(child.name)) child.delete()
    }
    pruneUnreferencedAssetsLocked()
  }

  private fun pruneUnreferencedAssetsLocked() {
    val files = assetsDirectory.listFiles() ?: return
    if (files.isEmpty()) return
    val referenced = downloads.flatMap { it.assets }.mapTo(mutableSetOf()) { it.sha256 }
    val bundlesRoot = File(baseDirectory, "bundles")
    bundlesRoot.listFiles()?.forEach { fpDir ->
      fpDir.listFiles()?.forEach { f ->
        if (f.isFile && f.name.endsWith(".assets.json")) {
          for (entry in parseStoredAssetIndex(f)) {
            referenced.add(entry.sha256)
          }
        }
      }
    }
    for (file in files) {
      val isRecent = now() - file.lastModified() in 0 until UNUSED_ASSET_MS
      if (!referenced.contains(file.name) && !isRecent) file.delete()
    }
  }

  /** Returns `false` when the state on disk is still the old one. */
  private fun persistLocked(): Boolean {
    if (stateLoadUnreadable) return false
    baseDirectory.mkdirs()
    val tmp = File(baseDirectory, ".state-${UUID.randomUUID()}.tmp")
    val bytes = state.toJsonString().toByteArray(Charsets.UTF_8)
    try {
      FileOutputStream(tmp).use { fos ->
        fos.write(bytes)
        fos.fd.sync()
      }
      if (tmp.renameTo(stateFile)) return true
    } catch (_: Exception) {}
    tmp.delete()
    return false
  }
}
