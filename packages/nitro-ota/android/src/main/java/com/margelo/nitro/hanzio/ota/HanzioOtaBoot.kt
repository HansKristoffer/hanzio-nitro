package com.margelo.nitro.hanzio.ota

import android.content.Context
import android.content.pm.ApplicationInfo
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.margelo.nitro.hanzio.ota.core.HanzioOtaStampedConfig
import com.margelo.nitro.hanzio.ota.core.HanzioOtaStore
import com.margelo.nitro.renderer.AndroidHost
import java.io.File

object HanzioOtaBoot {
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

  /** Forwarded from `MainActivity.releaseBundleFile()`. */
  fun releaseBundleFile(context: Context): File? {
    val store = initialize(context)
    return store.selectBundleForLaunch().bundleFile
  }

  /** Forwarded from `MainActivity.didStartReleaseBundle(file)`. */
  fun didStartReleaseBundle(context: Context, file: File?) {
    val store = initialize(context)
    store.markEvaluationSucceeded()
    if (file != null && store.recordForegroundMount()) {
      val ms = (store.config?.bootWatchdogMs ?: 10_000).toLong()
      startWatchdog(ms)
    }
  }

  /** Forwarded from `MainActivity.shouldRetryReleaseBundle(file, error)`. */
  fun shouldRetryReleaseBundle(context: Context, file: File, error: Throwable): Boolean {
    cancelWatchdog()
    val store = initialize(context)
    return store.triggerRollback(onlyIfUnconfirmed = false)
  }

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
      val store = _store ?: return@Runnable
      if (store.triggerRollback(onlyIfUnconfirmed = true)) {
        requestReload()
      }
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
