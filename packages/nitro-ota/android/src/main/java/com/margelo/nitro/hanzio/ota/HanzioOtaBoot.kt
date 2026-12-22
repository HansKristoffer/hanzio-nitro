package com.margelo.nitro.hanzio.ota

import android.content.Context
import android.content.pm.ApplicationInfo
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.margelo.nitro.hanzio.ota.core.HanzioOtaLaunchSelection
import com.margelo.nitro.hanzio.ota.core.HanzioOtaStampedConfig
import com.margelo.nitro.hanzio.ota.core.HanzioOtaStore
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitroui.runtime.OTABundleDescriptor
import com.margelo.nitroui.runtime.OTABundleProvider
import java.io.File

/** Tells NitroUI which bundle to start, and rolls back one that doesn't get the app running. */
internal object HanzioOtaBoot : OTABundleProvider {
  private val lock = Any()
  private val mainHandler = Handler(Looper.getMainLooper())
  @Volatile private var _store: HanzioOtaStore? = null
  private var watchdogRunnable: Runnable? = null
  private var watchdogRemainingMs: Long = 0L
  private var watchdogStartedAtMs: Long = 0L

  fun initialize(context: Context): HanzioOtaStore {
    _store?.let { return it }
    synchronized(lock) {
      _store?.let { return it }
      val appCtx = context.applicationContext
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
    // Starting the bundle blocks the main thread, so this only runs if it didn't take the app down.
    mainHandler.post { store.markEvaluationSucceeded() }
    return store.selectBundleForLaunch().toDescriptor()
  }

  override fun handleLaunchFailure(bundle: OTABundleDescriptor, error: Throwable): OTABundleDescriptor? {
    cancelWatchdog()
    val store = requireStore()
    store.triggerRollback(onlyIfUnconfirmed = false)
    return store.selectBundleForLaunch().toDescriptor()
  }

  override fun notifyForegroundLaunch(bundle: OTABundleDescriptor) {
    val store = requireStore()
    if (bundle.isOTA && store.recordForegroundMount()) {
      startWatchdog((store.config?.bootWatchdogMs ?: 10_000).toLong())
    }
  }

  /** An error nobody caught, for example in the first render. React shows nothing after that. */
  override fun reportUncaughtError(source: String, message: String) {
    // Nitro's words for a callback from JavaScript that is gone, so from the version before a reload.
    // On iOS, a window that was still closing is enough for that.
    if ("has already been destroyed" !in message) rollBackUnlessReady()
  }

  /** Goes back to the version before this one, unless the app already called `markReady`. */
  internal fun rollBackUnlessReady() {
    if (requireStore().triggerRollback(onlyIfUnconfirmed = true)) requestReload()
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
      rollBackUnlessReady()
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
