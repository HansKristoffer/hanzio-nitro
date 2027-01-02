package com.margelo.nitro.hanzio.ota.core

import org.json.JSONObject

sealed interface HanzioOtaAction {
  data object None : HanzioOtaAction
  data class Install(val sha256: String) : HanzioOtaAction
  data object RevertToEmbedded : HanzioOtaAction
}

/**
 * `selectOtaAction` from `src/core/selection.ts`, for the check after a crash that can't count on
 * JavaScript. Change them together. `test/parity.json` holds the cases that keep them the same.
 */
object HanzioOtaSelection {
  data class Input(
    val major: Int,
    val minMajor: Int,
    val activeSha256: String?,
    val pinnedSha256: String?,
    val allowDevMenu: Boolean,
    val installId: String,
    val blockedSha256s: Set<String>,
    val includedRelease: String?,
  )

  fun select(input: Input, track: JSONObject?): HanzioOtaAction {
    // Only a new store build helps, and JavaScript shows that screen.
    if (input.minMajor > 0 && input.major < input.minMajor) return HanzioOtaAction.None
    if (track == null || track.optInt("major", -1) != input.major) return HanzioOtaAction.None

    val list = track.optJSONArray("releases")
    val releases = (0 until (list?.length() ?: 0)).mapNotNull { list?.optJSONObject(it) }

    val pinned = input.pinnedSha256
    if (input.allowDevMenu && pinned != null) {
      if (pinned == HANZIO_OTA_EMBEDDED_TARGET) {
        return if (input.activeSha256 == null) HanzioOtaAction.None else HanzioOtaAction.RevertToEmbedded
      }
      if (pinned !in input.blockedSha256s && releases.any { it.optString("sha256") == pinned }) {
        return if (pinned == input.activeSha256) HanzioOtaAction.None else HanzioOtaAction.Install(pinned)
      }
    }

    val lastMinor = track.optInt("lastMinor", 0)
    val included = releases.withIndex().firstOrNull { (index, release) ->
      releaseId(release) == input.includedRelease && index == lastMinor - release.optInt("minor", 0)
    }?.value
    val selected = releases.firstOrNull { release ->
      val sha = release.optString("sha256")
      release === included ||
        (sha !in input.blockedSha256s &&
          (sha == input.activeSha256 || isInRollout(input.installId, sha, release.optInt("rollout", 100))))
    }
    val selectedSha = selected?.optString("sha256")
    return when {
      selectedSha != null && selectedSha == input.activeSha256 -> HanzioOtaAction.None
      selectedSha == null || selected === included ->
        if (input.activeSha256 == null) HanzioOtaAction.None else HanzioOtaAction.RevertToEmbedded
      else -> HanzioOtaAction.Install(selectedSha)
    }
  }

  fun isInRollout(installId: String, sha256: String, rollout: Int): Boolean =
    rollout >= 100 || (rollout > 0 && rolloutBucket(installId, sha256) < rollout)

  fun rolloutBucket(installId: String, sha256: String): Int =
    (HanzioOtaCrypto.sha256Hex("$installId:$sha256").take(8).toLong(16) % 100).toInt()

  private fun releaseId(release: JSONObject): String =
    "${release.optInt("minor", 0)}:${release.optString("gitSha")}:${release.optString("sha256")}"
}
