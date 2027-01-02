package com.margelo.nitro.hanzio.ota

import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.Promise
import com.margelo.nitro.core.callAndForget
import com.margelo.nitro.hanzio.ota.core.HANZIO_OTA_EMBEDDED_TARGET
import com.margelo.nitro.hanzio.ota.core.HanzioOtaCrypto
import com.margelo.nitro.hanzio.ota.core.HanzioOtaStore
import com.margelo.nitro.hanzio.ota.core.HanzioOtaUpdateClient
import org.json.JSONArray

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
      rolledBackReason = st.rolledBackReason ?: "",
      stagedTargetSha256 = st.stagedTargetSha256 ?: "",
      blacklistedSha256sJson = JSONArray(store.blockedSha256s()).toString(),
      cachedMinMajor = st.cachedMinMajor.toDouble(),
      cachedStoreUrl = st.cachedStoreUrl ?: "",
      includedRelease = cfg?.includedRelease ?: "",
      lastInstallJson = st.lastInstall?.toJson()?.toString() ?: "",
    )
  }

  override fun markReady() {
    HanzioOtaBoot.cancelWatchdog()
    HanzioOtaBoot.requireStore().markReady()
  }

  override fun reportBootError(reason: String) = HanzioOtaBoot.rollBackUnlessReady(reason)

  override fun fetchVerifiedManifests(): Promise<NativeVerifiedFetch> =
    Promise.async {
      val fetched = client().fetchManifests()
      NativeVerifiedFetch(fetched.policyJson, fetched.trackJson, fetched.offline, fetched.verificationError)
    }

  override fun downloadRelease(
    sha256: String,
    onProgress: Callback<(downloadedBytes: Double, totalBytes: Double) -> Unit>,
  ): Promise<Boolean> =
    Promise.async {
      val release = HanzioOtaBoot.requireStore().verifiedRelease(sha256)
        ?: throw IllegalArgumentException("Release $sha256 was not present in the last natively verified track.")
      client().install(release) { downloaded, total ->
        onProgress.callAndForget(downloaded.toDouble(), total.toDouble())
      }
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
      requireDevMenu()
      client().fetchDevIndex()
    }

  override fun setDevTarget(channel: String, pinnedSha256: String): Promise<Boolean> =
    Promise.async {
      val store = requireDevMenu()
      if (!HanzioOtaStore.isValidChannel(channel)) {
        throw IllegalArgumentException("Invalid OTA channel name: $channel")
      }
      val pinValue = pinnedSha256.ifEmpty { null }

      if (pinValue == HANZIO_OTA_EMBEDDED_TARGET) {
        store.applyDevChannelSwitch(channel, pinValue)
        store.stageRevertToEmbedded()
      } else {
        // The phone changes channel only once the update from there is complete.
        val verified = client().fetchTrack(channel)
        val releases = HanzioOtaUpdateClient.parseReleases(verified.jsonObject)
        val selected = if (pinValue != null) releases.firstOrNull { it.sha256 == pinValue } else releases.firstOrNull()
        if (pinValue != null && selected == null) {
          throw IllegalArgumentException("Pinned release $pinValue was not found on channel $channel.")
        }
        val switchChannel = {
          store.applyDevChannelSwitch(channel, pinValue)
          store.recordVerifiedTrack(verified.revision, releases)
        }
        if (selected != null) {
          client().install(selected, onVerified = switchChannel)
        } else {
          switchChannel()
          store.stageRevertToEmbedded()
        }
      }
      if (store.promoteStagedForReload()) HanzioOtaBoot.requestReload()
      true
    }

  override fun resetDevTarget() {
    val store = HanzioOtaBoot.requireStore()
    if (store.resetDevTarget()) {
      store.promoteStagedForReload()
      HanzioOtaBoot.requestReload()
    }
  }

  private fun client() = HanzioOtaUpdateClient(HanzioOtaBoot.requireStore())

  private fun requireDevMenu(): HanzioOtaStore {
    val store = HanzioOtaBoot.requireStore()
    check(store.config?.allowDevMenu == true) { "Dev menu is disabled on this build." }
    return store
  }

  companion object : HybridHanzioOtaSpec.Companion {
    override fun constructor(): HybridHanzioOta = HybridHanzioOta()
  }
}
