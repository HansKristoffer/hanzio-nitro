package com.margelo.nitro.hanzio.ota

import android.content.Context
import android.content.pm.ApplicationInfo
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.margelo.nitro.hanzio.ota.core.HanzioOtaAssetIndex
import com.margelo.nitro.hanzio.ota.core.HanzioOtaLaunchSelection
import com.margelo.nitro.hanzio.ota.core.HanzioOtaStampedConfig
import com.margelo.nitro.hanzio.ota.core.HanzioOtaStore
import com.margelo.nitro.hanzio.ota.core.HanzioOtaUpdateClient
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.OTAAssetProvider
import com.margelo.nitro.renderer.OTAAssetRegistry
import com.margelo.nitro.renderer.OTABitmapAsset
import com.margelo.nitroui.runtime.OTABundleDescriptor
import com.margelo.nitroui.runtime.OTABundleProvider
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

private class HanzioOtaAssetProviderAdapter(
  private val index: HanzioOtaAssetIndex,
) : OTAAssetProvider {
  override fun resolveImage(name: String, displayScale: Int): OTABitmapAsset? {
    val asset = index.resolveImage(name, displayScale) ?: return null
    return OTABitmapAsset(asset.file, scale = asset.scale)
  }

  override fun hasImage(name: String): Boolean = index.hasImage(name)

  override fun resolveFont(name: String): File? = index.resolveFont(name)
}

/** Tells NitroUI which bundle to start, serves its OTA assets, and rolls back one that doesn't get the app running. */
internal object HanzioOtaBoot : OTABundleProvider {
  private val lock = Any()
  private val mainHandler = Handler(Looper.getMainLooper())
  @Volatile private var _store: HanzioOtaStore? = null
  private lateinit var appContext: Context
  internal val client by lazy { HanzioOtaUpdateClient(requireStore()) }
  private var watchdogRunnable: Runnable? = null
  private var watchdogRemainingMs: Long = 0L
  private var watchdogStartedAtMs: Long = 0L
  private val endSession = Runnable { requireStore().endSession() }
  private var recoveryStarted = false
  private var isInBackground = false
  private var reloadWhenVisible = false

  /** After this long on screen, a crash no longer counts as one while starting. */
  private const val SESSION_SETTLES_MS = 30_000L
  /** From this many early crashes in a row, the app waits for the fix before it starts again. */
  private const val CRASHES_BEFORE_WAITING = 3
  private const val RECOVERY_WAIT_SECONDS = 4L

  fun initialize(context: Context): HanzioOtaStore {
    _store?.let { return it }
    synchronized(lock) {
      _store?.let { return it }
      val appCtx = context.applicationContext
      appContext = appCtx
      val isDebug = (appCtx.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
      val config = if (isDebug) null else loadStampedConfig(appCtx)
      val baseDir = File(appCtx.noBackupFilesDir, "hanzio-ota")
      val created = HanzioOtaStore(baseDir, config)
      _store = created
      return created
    }
  }

  internal fun requireStore(): HanzioOtaStore =
    checkNotNull(_store) { "HanzioOtaBoot.initialize(context) must run before accessing HanzioOta." }

  override fun resolveBundle(embeddedAssetName: String): OTABundleDescriptor? {
    cancelWatchdog()
    val store = requireStore()
    store.embeddedBundle = { appContext.assets.open(embeddedAssetName).use { it.readBytes() } }
    // By the time JavaScript asks for updates, the answer is here.
    client.checkEarly()
    // Starting the bundle blocks the main thread, so this only runs if it didn't take the app down.
    mainHandler.post { store.markEvaluationSucceeded() }
    recoverAfterCrash(store)
    val selection = store.selectBundleForLaunch(opensSession = true)
    updateAssetProvider(store, selection.activeSha256)
    return selection.toDescriptor()
  }

  /**
   * An app that crashes right after it starts may never get to its own update check, so this one
   * runs next to it. If that isn't fast enough either, the app waits a moment for the fix.
   */
  private fun recoverAfterCrash(store: HanzioOtaStore) {
    val crashes = store.crashesToRecoverFrom
    if (crashes == 0 || recoveryStarted) return
    recoveryStarted = true
    val done = CountDownLatch(1)
    thread(name = "hanzio-ota-recovery", isDaemon = true) {
      try {
        client.recover()
      } catch (_: Exception) {
        // The next launch tries again.
      } finally {
        done.countDown()
      }
    }
    if (crashes >= CRASHES_BEFORE_WAITING) done.await(RECOVERY_WAIT_SECONDS, TimeUnit.SECONDS)
  }

  override fun handleLaunchFailure(bundle: OTABundleDescriptor, error: Throwable): OTABundleDescriptor? {
    cancelWatchdog()
    val store = requireStore()
    store.triggerRollback(onlyIfUnconfirmed = false, reason = "launch_failure: ${error.message ?: error.javaClass.simpleName}")
    val selection = store.selectBundleForLaunch()
    updateAssetProvider(store, selection.activeSha256)
    return selection.toDescriptor()
  }

  override fun willBootEmbedded() {
    updateAssetProvider(_store, null)
  }

  override fun notifyForegroundLaunch(bundle: OTABundleDescriptor) {
    val store = requireStore()
    mainHandler.removeCallbacks(endSession)
    mainHandler.postDelayed(endSession, SESSION_SETTLES_MS)
    if (bundle.isOTA && store.recordForegroundMount()) {
      startWatchdog((store.config?.bootWatchdogMs ?: 10_000).toLong())
    }
  }

  /** An error nobody caught, for example in the first render. React shows nothing after that. */
  override fun reportUncaughtError(source: String, message: String) {
    // Nitro's words for a callback from JavaScript that is gone, so from the version before a reload.
    // On iOS, a window that was still closing is enough for that.
    if ("has already been destroyed" in message) return
    if (isInBackground && requireStore().holdForReload()) {
      cancelWatchdog()
      reloadWhenVisible = true
      return
    }
    rollBackUnlessReady("uncaught_error($source): $message")
  }

  internal fun onVisible() {
    isInBackground = false
    if (!reloadWhenVisible) return
    reloadWhenVisible = false
    requestReload()
  }

  internal fun onHidden() {
    isInBackground = true
  }

  /** Goes back to the version before this one, unless the app already called `markReady`. */
  internal fun rollBackUnlessReady(reason: String? = null) {
    if (requireStore().triggerRollback(onlyIfUnconfirmed = true, reason = reason)) requestReload()
  }

  private fun updateAssetProvider(store: HanzioOtaStore?, activeSha256: String?) {
    val index = if (store != null && activeSha256 != null) store.assetIndex(activeSha256) else null
    OTAAssetRegistry.provider = index?.let { HanzioOtaAssetProviderAdapter(it) }
    OTAAssetRegistry.clearCaches()
  }

  /** `null` starts the bundle inside the APK. */
  private fun HanzioOtaLaunchSelection.toDescriptor(): OTABundleDescriptor? =
    bundleFile?.let { OTABundleDescriptor(it.absolutePath, "app:///main.hbc", isOTA = true) }

  internal fun cancelWatchdog() {
    synchronized(lock) {
      watchdogRunnable?.let { mainHandler.removeCallbacks(it) }
      watchdogRunnable = null
      watchdogRemainingMs = 0L
      watchdogStartedAtMs = 0L
    }
  }

  internal fun pauseWatchdog() {
    synchronized(lock) {
      val runnable = watchdogRunnable ?: return
      mainHandler.removeCallbacks(runnable)
      watchdogRunnable = null
      val elapsed = SystemClock.elapsedRealtime() - watchdogStartedAtMs
      watchdogRemainingMs = maxOf(250L, watchdogRemainingMs - elapsed)
      watchdogStartedAtMs = 0L
    }
  }

  internal fun resumeWatchdog() {
    synchronized(lock) {
      if (watchdogRunnable != null || watchdogRemainingMs <= 0L) return
      scheduleWatchdogLocked(watchdogRemainingMs)
    }
  }

  /**
   * Post reload asynchronously on the main Looper (matching HybridApplication.reloadRuntime)
   * so session.close() never destroys the live JS runtime mid-call. Safe no-op when detached.
   */
  internal fun requestReload() {
    cancelWatchdog()
    mainHandler.post {
      AndroidHost.reload?.invoke()
    }
  }

  private fun startWatchdog(milliseconds: Long) {
    val clamped = maxOf(1_000L, milliseconds)
    synchronized(lock) {
      watchdogRunnable?.let { mainHandler.removeCallbacks(it) }
      watchdogRemainingMs = clamped
      scheduleWatchdogLocked(clamped)
    }
  }

  private fun scheduleWatchdogLocked(milliseconds: Long) {
    watchdogStartedAtMs = SystemClock.elapsedRealtime()
    val runnable = Runnable {
      synchronized(lock) {
        watchdogRunnable = null
        watchdogRemainingMs = 0L
        watchdogStartedAtMs = 0L
      }
      rollBackUnlessReady("boot_watchdog_timeout")
    }
    watchdogRunnable = runnable
    mainHandler.postDelayed(runnable, milliseconds)
  }

  private fun loadStampedConfig(context: Context): HanzioOtaStampedConfig? {
    return try {
      val json = context.assets.open("hanzio-ota.json").bufferedReader(Charsets.UTF_8).use { it.readText() }
      HanzioOtaStampedConfig.fromJson(json)
    } catch (_: Exception) {
      null
    }
  }
}
