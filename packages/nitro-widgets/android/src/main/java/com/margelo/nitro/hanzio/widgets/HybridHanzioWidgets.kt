package com.margelo.nitro.hanzio.widgets

import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.Promise

class HybridHanzioWidgets : HybridHanzioWidgetsSpec() {
  private val memoryStore = mutableMapOf<String, String>()

  override fun setWidgetItem(suiteName: String, key: String, value: String) {
    memoryStore["$suiteName::$key"] = value
  }

  override fun getWidgetItem(suiteName: String, key: String): String? =
    memoryStore["$suiteName::$key"]

  override fun removeWidgetItem(suiteName: String, key: String) {
    memoryStore.remove("$suiteName::$key")
  }

  override fun reloadAllTimelines() {}

  override fun reloadTimelines(ofKind: String) {}

  override fun publishWidgetSnapshot(suiteName: String, key: String, kind: String, json: String) {
    memoryStore["$suiteName::$key"] = json
  }

  override fun hasInstalledWidget(kind: String): Promise<Boolean> = Promise.async { false }

  override fun isLiveActivitySupported(): Boolean = false

  override fun startLiveActivity(input: StartLiveActivityInput): Promise<LiveActivityHandle> =
    Promise.async {
      throw IllegalStateException("iOS Live Activities are not supported on Android")
    }

  override fun updateLiveActivity(activityId: String, state: LiveActivityStateInput): Promise<Boolean> =
    Promise.async { false }

  override fun endLiveActivity(activityId: String, dismissalPolicy: String): Promise<Boolean> =
    Promise.async { false }

  override fun endAllLiveActivities(): Promise<Unit> = Promise.async {}

  override fun dismissEndedLiveActivities() {}

  override fun listActiveLiveActivityIds(): Array<String> = emptyArray()

  override fun setPushTokenListener(callback: Callback<(activityId: String, token: String) -> Unit>?) {}

  override fun setPushToStartTokenListener(callback: Callback<(token: String) -> Unit>?) {}

  companion object : HybridHanzioWidgetsSpec.Companion {
    override fun constructor() = HybridHanzioWidgets()
  }
}
