package com.margelo.nitro.hanzio.device

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Debug
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Log
import androidx.core.app.NotificationManagerCompat
import androidx.core.view.WindowCompat
import com.margelo.nitro.core.ArrayBuffer
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.Promise
import com.margelo.nitro.core.callOnUI
import java.io.File
import java.lang.ref.WeakReference
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Locale

class HybridHanzioDevice : HybridHanzioDeviceSpec() {
  private val secureRandom = SecureRandom()
  private var networkCallback: ConnectivityManager.NetworkCallback? = null

  private var cachedVibrator: Vibrator? = null
  private var vibratePermissionChecked = false
  private var hasVibratePermission = false

  private fun getVibrator(): Vibrator? {
    val ctx = currentActivity ?: appContext ?: return null
    if (!vibratePermissionChecked) {
      hasVibratePermission =
        ctx.checkSelfPermission(Manifest.permission.VIBRATE) == PackageManager.PERMISSION_GRANTED
      vibratePermissionChecked = true
      if (!hasVibratePermission) {
        Log.w("HanzioDevice", "Haptics need android.permission.VIBRATE in the app's AndroidManifest.xml")
      }
    }
    if (!hasVibratePermission) return null
    cachedVibrator?.let { return it }
    val vibrator =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val manager = ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
        manager?.defaultVibrator
      } else {
        @Suppress("DEPRECATION")
        ctx.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
      }
    cachedVibrator = vibrator
    return vibrator
  }

  private fun vibrate(durationMs: Long, amplitude: Int, predefinedEffect: Int? = null) {
    val vibrator = getVibrator() ?: return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && predefinedEffect != null) {
      vibrator.vibrate(VibrationEffect.createPredefined(predefinedEffect))
    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      vibrator.vibrate(VibrationEffect.createOneShot(durationMs, amplitude))
    } else {
      @Suppress("DEPRECATION")
      vibrator.vibrate(durationMs)
    }
  }

  override fun getSecureItem(key: String): String? = secureStore.get(key)

  override fun setSecureItem(key: String, value: String) = secureStore.set(key, value)

  override fun deleteSecureItem(key: String) = secureStore.remove(key)

  override fun randomBytes(length: Double): ArrayBuffer {
    val count = length.toInt().coerceAtLeast(0)
    val bytes = ByteArray(count)
    if (count > 0) secureRandom.nextBytes(bytes)
    return ArrayBuffer.copy(bytes)
  }

  override fun digest(algorithm: String, data: ArrayBuffer): ArrayBuffer {
    val normalized =
      when (algorithm.uppercase(Locale.US)) {
        "SHA-256", "SHA256" -> "SHA-256"
        "SHA-384", "SHA384" -> "SHA-384"
        "SHA-512", "SHA512" -> "SHA-512"
        else -> throw IllegalArgumentException("Unsupported digest algorithm: $algorithm")
      }
    val digest = MessageDigest.getInstance(normalized)
    val bytes = data.toByteArray()
    return ArrayBuffer.copy(digest.digest(bytes))
  }

  override fun impact(style: String) {
    val (ms, amp, effect) =
      when (style) {
        "light" -> Triple(12L, 80, VibrationEffect.EFFECT_CLICK)
        "heavy" -> Triple(28L, 220, VibrationEffect.EFFECT_HEAVY_CLICK)
        else -> Triple(18L, 140, VibrationEffect.EFFECT_CLICK)
      }
    mainHandler.post { vibrate(ms, amp, effect) }
  }

  override fun selection() {
    mainHandler.post { vibrate(8L, 60, VibrationEffect.EFFECT_TICK) }
  }

  override fun notification(kind: String) {
    val (ms, amp, effect) =
      when (kind) {
        "error" -> Triple(35L, 240, VibrationEffect.EFFECT_DOUBLE_CLICK)
        "warning" -> Triple(22L, 160, VibrationEffect.EFFECT_HEAVY_CLICK)
        else -> Triple(16L, 130, VibrationEffect.EFFECT_CLICK)
      }
    mainHandler.post { vibrate(ms, amp, effect) }
  }

  override fun copyToClipboard(text: String) {
    val ctx = appContext ?: return
    val clipboard = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
    clipboard?.setPrimaryClip(ClipData.newPlainText("Copied Text", text))
  }

  override fun openExternalUrl(url: String): Promise<Boolean> = Promise.async {
    val ctx = appContext ?: return@async false
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    try {
      ctx.startActivity(intent)
      true
    } catch (_: Throwable) {
      false
    }
  }

  override fun openInAppBrowser(
    url: String,
    barTintHex: String,
    controlTintHex: String,
  ): Promise<Unit> = Promise.async {
    openExternalUrl(url).await()
  }

  override fun showAlert(
    title: String,
    message: String,
    buttons: Array<String>,
    destructiveIndex: Double,
    cancelIndex: Double,
  ): Promise<Double> {
    val promise = Promise<Double>()
    mainHandler.post {
      val act = currentActivity
      if (act == null) {
        promise.resolve(-1.0)
        return@post
      }
      val builder = AlertDialog.Builder(act)
        .setTitle(title)
        .setMessage(message.ifEmpty { null })
      val cancelIdx = cancelIndex.toInt()
      if (buttons.isEmpty()) {
        builder.setPositiveButton("OK") { _, _ -> promise.resolve(0.0) }
      } else {
        buttons.forEachIndexed { idx, label ->
          if (idx == cancelIdx) {
            builder.setNegativeButton(label) { _, _ -> promise.resolve(idx.toDouble()) }
          } else if (idx == buttons.lastIndex) {
            builder.setPositiveButton(label) { _, _ -> promise.resolve(idx.toDouble()) }
          } else {
            builder.setNeutralButton(label) { _, _ -> promise.resolve(idx.toDouble()) }
          }
        }
      }
      builder.setOnCancelListener { promise.resolve(cancelIdx.toDouble()) }
      builder.show()
    }
    return promise
  }

  override fun shareTextFile(filename: String, content: String, mimeType: String): Promise<Unit> =
    Promise.async {
      val ctx = appContext ?: return@async
      val file = File(ctx.cacheDir, filename)
      file.writeText(content)
      val intent = Intent(Intent.ACTION_SEND).apply {
        type = mimeType
        putExtra(Intent.EXTRA_TEXT, content)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      ctx.startActivity(Intent.createChooser(intent, filename).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

  /** These calls can't report a failure, so the log at least says why nothing happens. */
  private fun warnUnsupported(name: String) {
    Log.w("HanzioDevice", "$name is not supported on Android yet and does nothing")
  }

  override fun requestAppReview(): Promise<Unit> = Promise.async { warnUnsupported("requestAppReview") }

  override fun requestPushPermission(): Promise<String> = getPushPermissionStatus()

  override fun getPushPermissionStatus(): Promise<String> = Promise.async {
    val ctx = currentActivity ?: appContext ?: return@async "undetermined"
    if (NotificationManagerCompat.from(ctx).areNotificationsEnabled()) "granted" else "denied"
  }

  override fun getDevicePushToken(): Promise<String?> = Promise.async {
    warnUnsupported("getDevicePushToken")
    null
  }

  override fun getApsEnvironment(): String = "production"

  override fun setNotificationResponseListener(callback: Callback<(bodyJson: String) -> Unit>?) {
    notificationCallback = callback
  }

  override fun setAppShortcuts(items: Array<AppShortcutItem>) = warnUnsupported("setAppShortcuts")

  override fun setAppShortcutListener(callback: Callback<(href: String) -> Unit>?) {
    shortcutCallback = callback
  }

  override fun getNetworkPath(): NetworkPath {
    val ctx = appContext ?: return NetworkPath("unknown", "none")
    val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
      ?: return NetworkPath("unknown", "none")
    val caps = cm.getNetworkCapabilities(cm.activeNetwork)
      ?: return NetworkPath("offline", "none")
    return networkPath(caps)
  }

  private fun networkPath(caps: NetworkCapabilities): NetworkPath {
    val online = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    val kind =
      when {
        caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
        caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
        caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "wired"
        online -> "other"
        else -> "none"
      }
    return NetworkPath(if (online) "online" else "offline", kind)
  }

  override fun setNetworkPathListener(callback: Callback<(path: NetworkPath) -> Unit>?) {
    val ctx = appContext
    val cm = ctx?.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
    networkCallback?.let { cb ->
      try {
        cm?.unregisterNetworkCallback(cb)
      } catch (_: Throwable) {}
    }
    networkCallback = null
    if (callback == null || cm == null) return

    // Asking for the current network in here can still return the old one, so use what Android passes.
    val cb = object : ConnectivityManager.NetworkCallback() {
      private var last: NetworkPath? = null

      /** Also called for every new network, and whenever the signal strength changes. */
      override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) = report(networkPath(caps))

      override fun onLost(network: Network) = report(NetworkPath("offline", "none"))

      private fun report(path: NetworkPath) {
        if (path == last) return
        last = path
        callback.callOnUI(path)
      }
    }
    networkCallback = cb
    try {
      // On the main thread, because callOnUI calls straight into JS.
      cm.registerDefaultNetworkCallback(cb, mainHandler)
    } catch (_: Throwable) {}
  }

  override fun getPlatform(): String = "android"

  override fun getAppVersion(): String {
    val ctx = appContext ?: return "0.0.0"
    return try {
      ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName ?: "0.0.0"
    } catch (_: Throwable) {
      "0.0.0"
    }
  }

  override fun getBuildNumber(): String {
    val ctx = appContext ?: return "1"
    return try {
      val info = ctx.packageManager.getPackageInfo(ctx.packageName, 0)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        info.longVersionCode.toString()
      } else {
        @Suppress("DEPRECATION")
        info.versionCode.toString()
      }
    } catch (_: Throwable) {
      "1"
    }
  }

  override fun isPhysicalDevice(): Boolean {
    val fingerprint = Build.FINGERPRINT
    val model = Build.MODEL
    return !(fingerprint.startsWith("generic")
      || fingerprint.startsWith("unknown")
      || model.contains("Emulator")
      || model.contains("Android SDK built for"))
  }

  override fun getSystemLocale(): String = Locale.getDefault().toLanguageTag()

  override fun getWindowMetrics(): WindowMetrics {
    val metrics = appContext?.resources?.displayMetrics
    val density = metrics?.density ?: 3.0f
    return WindowMetrics(
      width = ((metrics?.widthPixels ?: 1170) / density).toDouble(),
      height = ((metrics?.heightPixels ?: 2532) / density).toDouble(),
      scale = density.toDouble(),
    )
  }

  override fun getMemoryUsageBytes(): Double {
    val runtime = Runtime.getRuntime()
    val jvmUsed = runtime.totalMemory() - runtime.freeMemory()
    val nativeUsed = Debug.getNativeHeapAllocatedSize()
    return (jvmUsed + nativeUsed).toDouble()
  }

  override fun getProcessUptimeMs(): Double {
    return (SystemClock.elapsedRealtime() - HanzioDeviceInitializer.launchElapsedMs).toDouble()
  }

  override fun getInitialUrl(): String? {
    val value = pendingInitialUrl
    pendingInitialUrl = null
    return value
  }

  override fun setStatusBarStyle(style: String) {
    mainHandler.post {
      val window = currentActivity?.window ?: return@post
      val nightMode = window.context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
      val darkIcons =
        when (style) {
          "dark" -> true
          "light" -> false
          else -> nightMode != Configuration.UI_MODE_NIGHT_YES
        }
      WindowCompat.getInsetsController(window, window.decorView).isAppearanceLightStatusBars = darkIcons
    }
  }

  override fun setAppStateListener(callback: Callback<(state: String) -> Unit>?) {
    appStateCallback = callback
  }

  override fun setIncomingUrlListener(callback: Callback<(url: String) -> Unit>?) {
    incomingUrlCallback = callback
  }

  companion object : HybridHanzioDeviceSpec.Companion {
    private val mainHandler = Handler(Looper.getMainLooper())
    @Volatile var appContext: Context? = null
    @Volatile private var activityRef: WeakReference<Activity>? = null
    @Volatile var pendingInitialUrl: String? = null
    @Volatile var appStateCallback: Callback<(state: String) -> Unit>? = null
    @Volatile var incomingUrlCallback: Callback<(url: String) -> Unit>? = null
    @Volatile var notificationCallback: Callback<(bodyJson: String) -> Unit>? = null
    @Volatile var shortcutCallback: Callback<(href: String) -> Unit>? = null

    /** One for the whole process, because it caches what it has decrypted. */
    private val secureStore by lazy {
      SecureStore(checkNotNull(appContext) { "HanzioDevice was used before an Activity started" })
    }

    @Volatile private var secureStoreWarmed = false

    /** Starts Keystore + SharedPreferences decryption off the UI thread during Activity init. */
    fun warmSecureStoreAsync() {
      if (secureStoreWarmed || appContext == null) return
      secureStoreWarmed = true
      Thread(
        {
          try {
            secureStore.warm()
          } catch (error: Throwable) {
            Log.w("HanzioDevice", "Background secure store warm failed", error)
          }
        },
        "hanzio-secure-warm",
      ).start()
    }

    val currentActivity: Activity?
      get() = activityRef?.get()

    fun attachActivity(activity: Activity) {
      appContext = activity.applicationContext
      activityRef = WeakReference(activity)
    }

    /**
     * Android keeps the launch intent and hands it out again when it recreates the Activity, after a
     * rotation or from the recent apps list. Only a real launch may open its link.
     */
    fun receiveLaunchLink(activity: Activity, isRestored: Boolean) {
      val intent = activity.intent ?: return
      val isFromRecents = intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
      if (isRestored || isFromRecents || activity.lastNonConfigurationInstance != null) return
      // JS starts after this. A listener left over from an earlier run would swallow the link.
      incomingUrlCallback = null
      pendingInitialUrl = intent.dataString
    }

    /** A link opened while the app runs. It goes to the listener or waits for `getInitialUrl`, never both. */
    fun receiveLink(intent: Intent) {
      val url = intent.dataString ?: return
      val callback = incomingUrlCallback
      if (callback != null) callback.callOnUI(url) else pendingInitialUrl = url
    }

    fun emitAppState(state: String) {
      appStateCallback?.callOnUI(state)
    }

    override fun constructor() = HybridHanzioDevice()
  }
}
