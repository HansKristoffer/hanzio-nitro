package com.margelo.nitro.hanzio.device

import android.app.Activity
import android.app.Application
import android.os.Bundle
import android.os.SystemClock
import com.margelo.nitroui.runtime.NitroActivity
import com.margelo.nitroui.runtime.NitroActivityInitializer
import java.util.concurrent.atomic.AtomicBoolean

object HanzioDeviceInitializer : NitroActivityInitializer {
  private val registered = AtomicBoolean(false)
  internal val launchElapsedMs: Long = SystemClock.elapsedRealtime()

  override fun onCreate(activity: NitroActivity) {
    HybridHanzioDevice.attachActivity(activity)
    if (registered.compareAndSet(false, true)) {
      activity.application.registerActivityLifecycleCallbacks(
        object : Application.ActivityLifecycleCallbacks {
          override fun onActivityResumed(a: Activity) {
            HybridHanzioDevice.attachActivity(a)
            HybridHanzioDevice.emitAppState("active")
          }

          override fun onActivityPaused(a: Activity) {
            HybridHanzioDevice.emitAppState("background")
          }

          override fun onActivityCreated(a: Activity, b: Bundle?) {}
          override fun onActivityStarted(a: Activity) {}
          override fun onActivityStopped(a: Activity) {}
          override fun onActivitySaveInstanceState(a: Activity, outState: Bundle) {}
          override fun onActivityDestroyed(a: Activity) {}
        }
      )
    }
  }
}
