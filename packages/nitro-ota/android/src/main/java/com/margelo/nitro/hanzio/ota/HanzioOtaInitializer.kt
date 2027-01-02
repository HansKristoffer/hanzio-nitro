package com.margelo.nitro.hanzio.ota

import android.app.Activity
import android.app.Application
import android.os.Bundle
import com.margelo.nitroui.runtime.NitroActivity
import com.margelo.nitroui.runtime.NitroActivityInitializer
import java.util.concurrent.atomic.AtomicBoolean

object HanzioOtaInitializer : NitroActivityInitializer {
  private val registered = AtomicBoolean(false)

  override fun onCreate(activity: NitroActivity) {
    val store = HanzioOtaBoot.initialize(activity.applicationContext)
    // Debug builds, and builds without a stamped hanzio-ota.json, always run their own bundle.
    if (store.config == null || !registered.compareAndSet(false, true)) return
    NitroActivity.otaBundleProvider = HanzioOtaBoot
    activity.application.registerActivityLifecycleCallbacks(
      object : Application.ActivityLifecycleCallbacks {
        private var visible = 0

        override fun onActivityResumed(a: Activity) {
          HanzioOtaBoot.resumeWatchdog()
        }

        override fun onActivityPaused(a: Activity) {
          HanzioOtaBoot.pauseWatchdog()
          store.markLeftForeground()
        }

        override fun onActivityCreated(a: Activity, b: Bundle?) {}
        override fun onActivityStarted(a: Activity) {
          visible += 1
          HanzioOtaBoot.onVisible()
        }

        override fun onActivityStopped(a: Activity) {
          visible -= 1
          if (visible <= 0) HanzioOtaBoot.onHidden()
        }

        override fun onActivitySaveInstanceState(a: Activity, outState: Bundle) {}
        override fun onActivityDestroyed(a: Activity) {}
      },
    )
  }
}
