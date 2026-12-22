package com.margelo.nitro.hanzio.video

import android.graphics.Bitmap
import android.graphics.Color
import android.media.MediaMetadataRetriever
import android.media.MediaPlayer
import android.net.Uri
import android.widget.MediaController
import android.widget.VideoView
import com.margelo.nitro.core.ArrayBuffer
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.Promise
import com.margelo.nitro.core.callAndForget
import com.margelo.nitro.core.callOnUI
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState
import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlin.math.roundToInt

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
        videoView.setBackgroundColor(Color.BLACK)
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

  override var showsControls: Boolean = false
    set(value) {
      field = value
      videoView.setMediaController(if (value) MediaController(videoView.context) else null)
    }

  override var onReady: Callback<(width: Double, height: Double, durationSeconds: Double) -> Unit>? = null
  override var onLoadError: Callback<(message: String) -> Unit>? = null
  override var onEnded: Callback<() -> Unit>? = null

  override fun play() {
    paused = false
  }

  override fun pause() {
    paused = true
  }

  init {
    nativeState.bind(this)
    videoView.setBackgroundColor(Color.BLACK)
    videoView.setOnPreparedListener { mp ->
      mediaPlayer = mp
      mp.isLooping = loop
      val vol = if (muted) 0f else 1f
      mp.setVolume(vol, vol)
      // callOnUI takes at most two arguments.
      onReady?.callAndForget(
        mp.videoWidth.toDouble(),
        mp.videoHeight.toDouble(),
        mp.duration / 1000.0,
      )
      if (!paused) videoView.start()
    }
    videoView.setOnInfoListener { _, what, _ ->
      // The background is drawn on top of the video, so it has to go once there is a picture.
      if (what == MediaPlayer.MEDIA_INFO_VIDEO_RENDERING_START) videoView.background = null
      false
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

class HybridHanzioVideoTools : HybridHanzioVideoToolsSpec() {
  override fun generatePoster(url: String, maxEdge: Double): Promise<ArrayBuffer> = Promise.async {
    val retriever = MediaMetadataRetriever()
    try {
      retriever.setDataSource(url, emptyMap())
      val frame = retriever.getFrameAtTime(0)
        ?: throw IllegalStateException("Could not decode first video frame")
      val scaled = if (maxEdge > 0 && max(frame.width, frame.height) > maxEdge) {
        val ratio = maxEdge / max(frame.width, frame.height)
        Bitmap.createScaledBitmap(
          frame,
          max(1, (frame.width * ratio).roundToInt()),
          max(1, (frame.height * ratio).roundToInt()),
          true,
        )
      } else {
        frame
      }
      val out = ByteArrayOutputStream()
      scaled.compress(Bitmap.CompressFormat.JPEG, 82, out)
      ArrayBuffer.copy(out.toByteArray())
    } finally {
      retriever.release()
    }
  }

  companion object : HybridHanzioVideoToolsSpec.Companion {
    override fun constructor() = HybridHanzioVideoTools()
  }
}
