package com.margelo.nitro.hanzio.video

import android.graphics.Color
import android.media.MediaPlayer
import android.net.Uri
import android.widget.VideoView
import com.margelo.nitro.core.Callback
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState

class HybridHanzioVideoView private constructor(
  private val videoView: VideoView,
  override val nativeState: ViewState,
) : HybridHanzioVideoViewSpec(), NativeView, ViewOperations by nativeState {
  private var mediaPlayer: MediaPlayer? = null
  private var lastSource = ""

  override var sourceUrl: String = ""
    set(value) {
      field = value
      if (value.isNotEmpty() && value != lastSource) {
        lastSource = value
        videoView.setVideoURI(Uri.parse(value))
      }
    }

  override var paused: Boolean = true
    set(value) {
      field = value
      if (value) {
        if (videoView.isPlaying) videoView.pause()
      } else {
        videoView.start()
      }
    }

  override var muted: Boolean = false
    set(value) {
      field = value
      val vol = if (value) 0f else 1f
      mediaPlayer?.setVolume(vol, vol)
    }

  override var loop: Boolean = false
    set(value) {
      field = value
      mediaPlayer?.isLooping = value
    }

  override var onReady: Callback<() -> Unit>? = null
  override var onLoadError: Callback<(message: String) -> Unit>? = null
  override var onEnded: Callback<() -> Unit>? = null

  init {
    nativeState.bind(this)
    videoView.setBackgroundColor(Color.BLACK)
    videoView.setOnPreparedListener { mp ->
      mediaPlayer = mp
      mp.isLooping = loop
      val vol = if (muted) 0f else 1f
      mp.setVolume(vol, vol)
      onReady?.callOnUI()
      if (!paused) videoView.start()
    }
    videoView.setOnCompletionListener {
      if (!loop) onEnded?.callOnUI()
    }
    videoView.setOnErrorListener { _, what, extra ->
      onLoadError?.callOnUI("Video playback error ($what/$extra)")
      true
    }
  }

  companion object : HybridHanzioVideoViewSpec.Companion {
    override fun constructor(): HybridHanzioVideoView {
      val view = VideoView(AndroidHost.context)
      return HybridHanzioVideoView(view, ViewState(view))
    }
  }
}
