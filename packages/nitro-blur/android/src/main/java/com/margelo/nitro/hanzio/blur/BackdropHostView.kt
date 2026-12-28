package com.margelo.nitro.hanzio.blur

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.RenderEffect
import android.graphics.RenderNode
import android.os.Build
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import androidx.annotation.RequiresApi
import com.margelo.nitro.renderer.Corner
import com.margelo.nitro.renderer.NitroViewGroup
import com.margelo.nitro.renderer.ViewState
import java.util.WeakHashMap
import kotlin.math.ceil
import kotlin.math.max

/**
 * Coordinates pre-draw and scroll invalidation across all `BackdropHostView` instances sharing
 * the same window `rootView`. A single shared `selfScheduled` flag prevents out-of-phase
 * multi-view ping-pong redraw loops, while `OnScrollChangedListener` keeps scrolling at full FPS.
 */
private class BackdropWindowCoordinator(private val root: View) {
  private val hosts = LinkedHashSet<BackdropHostView>()
  private var observer: ViewTreeObserver? = null
  private var selfScheduled = false

  private val preDrawListener = ViewTreeObserver.OnPreDrawListener {
    if (BackdropHostView.isCapturing) return@OnPreDrawListener true
    if (selfScheduled) {
      selfScheduled = false
      return@OnPreDrawListener true
    }
    invalidateAllHosts()
    true
  }

  private val scrollListener = ViewTreeObserver.OnScrollChangedListener {
    if (BackdropHostView.isCapturing) return@OnScrollChangedListener
    // Scroll events always represent external movement behind hosts; never swallow them.
    selfScheduled = false
    invalidateAllHosts()
  }

  fun attach(host: BackdropHostView) {
    val wasEmpty = hosts.isEmpty()
    hosts.add(host)
    if (wasEmpty) {
      val vto = root.viewTreeObserver
      if (vto.isAlive) {
        observer = vto
        vto.addOnPreDrawListener(preDrawListener)
        vto.addOnScrollChangedListener(scrollListener)
      }
    }
  }

  fun detach(host: BackdropHostView) {
    hosts.remove(host)
    if (hosts.isEmpty()) {
      observer?.let { vto ->
        if (vto.isAlive) {
          vto.removeOnPreDrawListener(preDrawListener)
          vto.removeOnScrollChangedListener(scrollListener)
        }
      }
      observer = null
      selfScheduled = false
    }
  }

  private fun invalidateAllHosts() {
    var invalidatedAny = false
    for (host in hosts) {
      if (host.isAttachedToWindow && host.isShown && host.width > 0 && host.height > 0 && host.shouldCaptureBackdrop()) {
        host.markBackdropDirtyFromCoordinator()
        invalidatedAny = true
      }
    }
    if (invalidatedAny) {
      selfScheduled = true
    }
  }

  companion object {
    private val coordinators = WeakHashMap<View, BackdropWindowCoordinator>()

    fun forRoot(root: View): BackdropWindowCoordinator =
      coordinators.getOrPut(root) { BackdropWindowCoordinator(root) }
  }
}

/**
 * `NitroViewGroup` subclass that captures only views drawn behind itself (walking the ancestor
 * chain and stopping before itself so overlays above it never bleed into the blur) into a
 * hardware `RenderNode` on Android 12+ or a downsampled `Bitmap` on Android <12.
 *
 * The clipped backdrop draws inside `draw(canvas)` before `super.draw(canvas)` so `ViewState`'s
 * `GradientDrawable` border and translucent background composite above the blur and below children.
 */
internal abstract class BackdropHostView(context: Context) : NitroViewGroup(context) {
  companion object {
    // Re-entrancy guard shared across all backdrop hosts during behind-view capture.
    private var captureDepth = 0
    internal val isCapturing: Boolean
      get() = captureDepth > 0
  }

  private val clipPath = Path()
  private val clipRect = RectF()
  private val selfLoc = IntArray(2)
  private val rootLoc = IntArray(2)
  private val dstRect = Rect()

  private var renderNode: RenderNode? = null
  private var softwareBitmap: Bitmap? = null
  private var softwareCanvas: Canvas? = null

  private var backdropDirty = true
  private var isCapturingOwnBackdrop = false
  private var attachedRoot: View? = null

  init {
    setWillNotDraw(false)
  }

  protected open val captureScale: Int
    get() = 4

  protected open fun hasActiveEffect(): Boolean = true

  internal fun shouldCaptureBackdrop(): Boolean = hasActiveEffect()

  @RequiresApi(Build.VERSION_CODES.S)
  protected open fun createRenderEffect(nodeScale: Int): RenderEffect? = null

  @RequiresApi(Build.VERSION_CODES.S)
  protected open fun drawHardwareBackdrop(canvas: Canvas, node: RenderNode, nodeScale: Int) {
    val save = canvas.save()
    if (nodeScale > 1) {
      canvas.scale(nodeScale.toFloat(), nodeScale.toFloat())
    }
    canvas.drawRenderNode(node)
    canvas.restoreToCount(save)
  }

  protected open fun softwareBlurRadius(scale: Int): Int = 8

  protected open fun drawSoftwareBitmap(canvas: Canvas, bitmap: Bitmap, dst: Rect) {
    canvas.drawBitmap(bitmap, null, dst, null)
  }

  protected open fun drawBackdropForeground(canvas: Canvas) {}

  protected open fun onReleaseRenderNodes() {}

  protected fun markBackdropDirty() {
    backdropDirty = true
    invalidate()
  }

  internal fun markBackdropDirtyFromCoordinator() {
    backdropDirty = true
    invalidate()
  }

  /** Returns the 4 corner radii `[TL, TR, BR, BL]` in pixels from Nitro's `ViewState`. */
  protected fun readCornerRadiiPx(): FloatArray {
    val state = tag as? ViewState ?: return floatArrayOf(0f, 0f, 0f, 0f)
    val r = (state.cornerRadius * state.density).toFloat().coerceAtLeast(0f)
    if (r <= 0f) return floatArrayOf(0f, 0f, 0f, 0f)
    val masked = state.maskedCorners
    return floatArrayOf(
      if (Corner.TOPLEFT in masked) r else 0f,
      if (Corner.TOPRIGHT in masked) r else 0f,
      if (Corner.BOTTOMRIGHT in masked) r else 0f,
      if (Corner.BOTTOMLEFT in masked) r else 0f,
    )
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    backdropDirty = true
    val root = rootView
    if (root != null) {
      attachedRoot = root
      BackdropWindowCoordinator.forRoot(root).attach(this)
    }
  }

  override fun onDetachedFromWindow() {
    attachedRoot?.let { root ->
      BackdropWindowCoordinator.forRoot(root).detach(this)
    }
    attachedRoot = null
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      renderNode?.discardDisplayList()
    }
    renderNode = null
    onReleaseRenderNodes()
    softwareBitmap?.recycle()
    softwareBitmap = null
    softwareCanvas = null
    super.onDetachedFromWindow()
  }

  override fun draw(canvas: Canvas) {
    // Never draw into our own backdrop. Another host may draw us into its backdrop, so that a
    // glass button on top of a blur shows the blur and not the sharp content under it.
    if (isCapturingOwnBackdrop) return

    if (width > 0 && height > 0 && hasActiveEffect()) {
      val clipSave = canvas.save()
      applyRoundedClip(canvas)

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && canvas.isHardwareAccelerated) {
        drawHardwarePass(canvas)
      } else {
        drawSoftwarePass(canvas)
      }
      drawBackdropForeground(canvas)
      canvas.restoreToCount(clipSave)
    }

    // Draws ViewState's GradientDrawable (border + translucent background) above the backdrop,
    // then dispatches draw to React children on top.
    super.draw(canvas)
  }

  private fun applyRoundedClip(canvas: Canvas) {
    val corners = readCornerRadiiPx()
    val hasRoundedCorners = corners.any { it > 0f }
    if (!hasRoundedCorners) {
      canvas.clipRect(0, 0, width, height)
      return
    }
    clipRect.set(0f, 0f, width.toFloat(), height.toFloat())
    clipPath.reset()
    clipPath.addRoundRect(
      clipRect,
      floatArrayOf(
        corners[0], corners[0],
        corners[1], corners[1],
        corners[2], corners[2],
        corners[3], corners[3],
      ),
      Path.Direction.CW,
    )
    canvas.clipPath(clipPath)
  }

  @RequiresApi(Build.VERSION_CODES.S)
  private fun drawHardwarePass(canvas: Canvas) {
    val scale = captureScale.coerceIn(1, 16)
    val nodeW = max(1, ceil(width.toFloat() / scale).toInt())
    val nodeH = max(1, ceil(height.toFloat() / scale).toInt())

    val node = renderNode ?: RenderNode("HanzioBackdrop").also { renderNode = it }
    if (backdropDirty || !node.hasDisplayList()) {
      backdropDirty = false
      node.setPosition(0, 0, nodeW, nodeH)
      val recording = node.beginRecording(nodeW, nodeH)
      try {
        captureBehindInto(recording, scale)
      } finally {
        node.endRecording()
      }
    }

    node.setRenderEffect(createRenderEffect(scale))
    drawHardwareBackdrop(canvas, node, scale)
  }

  private fun drawSoftwarePass(canvas: Canvas) {
    val scale = max(2, captureScale.coerceIn(1, 16))
    val bmpW = max(1, ceil(width.toFloat() / scale).toInt())
    val bmpH = max(1, ceil(height.toFloat() / scale).toInt())

    var bmp = softwareBitmap
    if (bmp == null || bmp.isRecycled || bmp.width != bmpW || bmp.height != bmpH) {
      bmp?.recycle()
      bmp = Bitmap.createBitmap(bmpW, bmpH, Bitmap.Config.ARGB_8888)
      softwareBitmap = bmp
      softwareCanvas = Canvas(bmp)
      backdropDirty = true
    }

    if (backdropDirty) {
      backdropDirty = false
      val c = softwareCanvas ?: Canvas(bmp).also { softwareCanvas = it }
      bmp.eraseColor(0)
      captureBehindInto(c, scale)
      val radius = softwareBlurRadius(scale)
      if (radius > 0) {
        FallbackStackBlur.blurInPlace(bmp, radius)
      }
    }

    dstRect.set(0, 0, width, height)
    drawSoftwareBitmap(canvas, bmp, dstRect)
  }

  /**
   * Walks from `rootView` down to `this`, drawing only ancestor backgrounds and preceding
   * siblings so views layered above `this` never bleed into the captured backdrop.
   */
  private fun captureBehindInto(target: Canvas, scale: Int) {
    val root = rootView ?: return
    if (root === this) return

    val chain = ArrayList<View>(16)
    var cursor: View? = this
    while (cursor != null) {
      chain.add(cursor)
      if (cursor === root) break
      cursor = cursor.parent as? View
    }
    if (chain.lastOrNull() !== root) return
    chain.reverse()

    getLocationInWindow(selfLoc)
    root.getLocationInWindow(rootLoc)
    val dx = (selfLoc[0] - rootLoc[0]).toFloat()
    val dy = (selfLoc[1] - rootLoc[1]).toFloat()

    val save = target.save()
    captureDepth += 1
    isCapturingOwnBackdrop = true
    try {
      if (scale > 1) {
        target.scale(1f / scale, 1f / scale)
      }
      target.translate(-dx, -dy)
      drawAncestorsBehind(target, chain, 0)
    } catch (_: Throwable) {
      // Defensive guard: never crash host drawing if a sibling view rejects offscreen capture.
    } finally {
      captureDepth -= 1
      isCapturingOwnBackdrop = false
      target.restoreToCount(save)
    }
  }

  private fun drawAncestorsBehind(canvas: Canvas, chain: List<View>, index: Int) {
    if (index >= chain.size - 1) return
    val container = chain[index]
    val nextBranch = chain[index + 1]

    val bg = container.background
    if (bg != null) {
      val bgSave = canvas.save()
      canvas.translate(container.scrollX.toFloat(), container.scrollY.toFloat())
      bg.draw(canvas)
      canvas.restoreToCount(bgSave)
    }

    if (container !is ViewGroup) return

    val count = container.childCount
    for (i in 0 until count) {
      val child = container.getChildAt(i)
      if (child === nextBranch) break
      if (child.visibility != View.VISIBLE || child.alpha <= 0f) continue

      val childSave = canvas.save()
      canvas.translate(
        (child.left - container.scrollX).toFloat(),
        (child.top - container.scrollY).toFloat(),
      )
      val m = child.matrix
      if (!m.isIdentity) {
        canvas.concat(m)
      }
      child.draw(canvas)
      canvas.restoreToCount(childSave)
    }

    val branchSave = canvas.save()
    canvas.translate(
      (nextBranch.left - container.scrollX).toFloat(),
      (nextBranch.top - container.scrollY).toFloat(),
    )
    val branchMatrix = nextBranch.matrix
    if (!branchMatrix.isIdentity) {
      canvas.concat(branchMatrix)
    }
    drawAncestorsBehind(canvas, chain, index + 1)
    canvas.restoreToCount(branchSave)
  }
}
