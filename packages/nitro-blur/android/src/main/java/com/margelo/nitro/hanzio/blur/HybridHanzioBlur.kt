package com.margelo.nitro.hanzio.blur

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorMatrixColorFilter
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import android.graphics.RenderEffect
import android.graphics.RenderNode
import android.graphics.RuntimeShader
import android.graphics.Shader
import android.os.Build
import android.util.TypedValue
import android.view.MotionEvent
import android.view.View
import android.widget.Button
import androidx.annotation.RequiresApi
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callOnUI
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.NitroViewGroup
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

// MARK: - Capability Tools

class HybridHanzioBlurTools : HybridHanzioBlurToolsSpec() {
  override fun isLiquidGlassAvailable(): Boolean =
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU

  override fun isReduceTransparencyEnabled(): Boolean = false

  override fun getPlatform(): String = "android"

  companion object : HybridHanzioBlurToolsSpec.Companion {
    override fun constructor(): HybridHanzioBlurTools = HybridHanzioBlurTools()
  }
}

// MARK: - BlurView (and VibrancyView Android fallback)

internal class BlurBackdropView(context: Context) : BackdropHostView(context) {
  private val fillPaint = Paint()

  var blurAmount: Double = 10.0
    set(value) {
      field = value
      markBackdropDirty()
    }

  var downsample: Int = 4
    set(value) {
      field = value.coerceIn(1, 16)
      markBackdropDirty()
    }

  var overlayColorRgba: Double? = null
    set(value) {
      field = value
      invalidate()
    }

  var materialTintRgba: Double = 0.0
    set(value) {
      field = value
      invalidate()
    }

  var materialSaturation: Double = 1.0
    set(value) {
      field = value
      invalidate()
    }

  var materialRadius: Double = 20.0
    set(value) {
      field = value
      invalidate()
    }

  override val captureScale: Int
    get() = downsample

  override fun hasActiveEffect(): Boolean =
    BlurMaterialMath.fraction(blurAmount) > 0f || overlayColorRgba != null

  private fun currentSpec(): MaterialDrawSpec =
    BlurMaterialMath.drawSpec(
      blurAmount = blurAmount,
      materialRadiusDp = materialRadius,
      materialTintRgba = materialTintRgba,
      materialSaturation = materialSaturation,
      density = resources.displayMetrics.density,
    )

  @RequiresApi(Build.VERSION_CODES.S)
  override fun createRenderEffect(nodeScale: Int): RenderEffect {
    val spec = currentSpec()
    val radius = BlurMaterialMath.nodeEffectRadius(spec.sigmaPx, nodeScale)
    val blurEffect = if (radius > 0f) {
      RenderEffect.createBlurEffect(radius, radius, Shader.TileMode.CLAMP)
    } else {
      RenderEffect.createOffsetEffect(0f, 0f)
    }

    if (abs(spec.saturation - 1f) < 0.01f) {
      return blurEffect
    }
    val satEffect = RenderEffect.createColorFilterEffect(
      ColorMatrixColorFilter(BlurMaterialMath.saturationMatrix(spec.saturation)),
    )
    return RenderEffect.createChainEffect(satEffect, blurEffect)
  }

  override fun softwareBlurRadius(scale: Int): Int {
    val spec = currentSpec()
    return (spec.sigmaPx / scale).roundToInt().coerceIn(0, 25)
  }

  override fun drawBackdropForeground(canvas: Canvas) {
    val spec = currentSpec()
    if (Color.alpha(spec.tintArgb) > 0) {
      fillPaint.color = spec.tintArgb
      canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), fillPaint)
    }
    overlayColorRgba?.let { rgba ->
      val overlay = rgbaDoubleToArgbInt(rgba)
      if (Color.alpha(overlay) > 0) {
        fillPaint.color = overlay
        canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), fillPaint)
      }
    }
  }
}

class HybridHanzioBlurView private constructor(
  private val hostView: BlurBackdropView,
  override val nativeState: ViewState,
) : HybridHanzioBlurViewSpec(), NativeView, ViewOperations by nativeState {
  override var blurType: String = "xlight"

  override var blurAmount: Double = 10.0
    set(value) {
      field = value
      hostView.blurAmount = value
    }

  override var downsampleFactor: Double = 4.0
    set(value) {
      field = value
      hostView.downsample = value.roundToInt()
    }

  override var reducedTransparencyFallbackColor: Double = 0xFFFFFFFF.toDouble()

  override var overlayColor: Double? = null
    set(value) {
      field = value
      hostView.overlayColorRgba = value
    }

  override var materialTint: Double = 0.0
    set(value) {
      field = value
      hostView.materialTintRgba = value
    }

  override var materialSaturation: Double = 1.0
    set(value) {
      field = value
      hostView.materialSaturation = value
    }

  override var materialRadius: Double = 20.0
    set(value) {
      field = value
      hostView.materialRadius = value
    }

  override var ignoreSafeArea: Boolean = true
  override var colorScheme: String = "system"

  init {
    nativeState.bind(this)
  }

  companion object : HybridHanzioBlurViewSpec.Companion {
    override fun constructor(): HybridHanzioBlurView {
      val view = BlurBackdropView(AndroidHost.context)
      return HybridHanzioBlurView(view, ViewState(view))
    }
  }
}

class HybridHanzioVibrancyView private constructor(
  private val hostView: BlurBackdropView,
  override val nativeState: ViewState,
) : HybridHanzioVibrancyViewSpec(), NativeView, ViewOperations by nativeState {
  override var blurType: String = "xlight"

  override var blurAmount: Double = 10.0
    set(value) {
      field = value
      hostView.blurAmount = value
    }

  override var reducedTransparencyFallbackColor: Double = 0xFFFFFFFF.toDouble()

  override var materialTint: Double = 0.0
    set(value) {
      field = value
      hostView.materialTintRgba = value
    }

  override var materialSaturation: Double = 1.0
    set(value) {
      field = value
      hostView.materialSaturation = value
    }

  override var materialRadius: Double = 20.0
    set(value) {
      field = value
      hostView.materialRadius = value
    }

  override var colorScheme: String = "system"

  init {
    nativeState.bind(this)
  }

  companion object : HybridHanzioVibrancyViewSpec.Companion {
    override fun constructor(): HybridHanzioVibrancyView {
      val view = BlurBackdropView(AndroidHost.context)
      return HybridHanzioVibrancyView(view, ViewState(view))
    }
  }
}

// MARK: - ProgressiveBlurView

internal class ProgressiveBackdropView(context: Context) : BackdropHostView(context) {
  companion object {
    private val BAND_WEIGHTS = floatArrayOf(0.22f, 0.45f, 0.72f, 1.0f)
  }

  private val maskPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_IN)
  }
  private val fillPaint = Paint()
  // Distinct RenderNode per band so RenderThread executes each band with its own RenderEffect.
  private var bandNodes: Array<RenderNode?>? = null

  var blurAmount: Double = 20.0
    set(value) {
      field = value
      markBackdropDirty()
    }

  var blurRadiusDp: Double? = null
    set(value) {
      field = value
      markBackdropDirty()
    }

  var direction: String = "blurredTopClearBottom"
    set(value) {
      field = value
      invalidate()
    }

  var startOffset: Double = 0.0
    set(value) {
      field = value
      invalidate()
    }

  var downsample: Int = 4
    set(value) {
      field = value.coerceIn(1, 16)
      markBackdropDirty()
    }

  var overlayColorRgba: Double? = null
    set(value) {
      field = value
      invalidate()
    }

  var fadeOverlay: Boolean = false
    set(value) {
      field = value
      invalidate()
    }

  var materialTintRgba: Double = 0.0
    set(value) {
      field = value
      invalidate()
    }

  var materialSaturation: Double = 1.0
    set(value) {
      field = value
      invalidate()
    }

  var materialRadius: Double = 20.0
    set(value) {
      field = value
      invalidate()
    }

  override val captureScale: Int
    get() = downsample

  override fun hasActiveEffect(): Boolean =
    BlurMaterialMath.fraction(blurAmount) > 0f || (blurRadiusDp ?: 0.0) > 0.0 || overlayColorRgba != null

  private fun currentSpec(): MaterialDrawSpec =
    BlurMaterialMath.drawSpec(
      blurAmount = blurAmount,
      materialRadiusDp = materialRadius,
      materialTintRgba = materialTintRgba,
      materialSaturation = materialSaturation,
      density = resources.displayMetrics.density,
      blurRadiusDp = blurRadiusDp,
    )

  override fun onReleaseRenderNodes() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      bandNodes?.forEach { it?.discardDisplayList() }
    }
    bandNodes = null
  }

  @RequiresApi(Build.VERSION_CODES.S)
  override fun createRenderEffect(nodeScale: Int): RenderEffect? = null

  @RequiresApi(Build.VERSION_CODES.S)
  override fun drawHardwareBackdrop(canvas: Canvas, node: RenderNode, nodeScale: Int) {
    val spec = currentSpec()
    val peakRadius = BlurMaterialMath.nodeEffectRadius(spec.sigmaPx, nodeScale)
    if (peakRadius <= 0f) return

    val w = width.toFloat()
    val h = height.toFloat()
    val nodeW = max(1, ceil(w / nodeScale).toInt())
    val nodeH = max(1, ceil(h / nodeScale).toInt())
    val offset = startOffset.toFloat().coerceIn(0f, 1f)
    val bandCount = BAND_WEIGHTS.size
    val nodes = bandNodes ?: arrayOfNulls<RenderNode>(bandCount).also { bandNodes = it }

    val satEffect = if (abs(spec.saturation - 1f) >= 0.01f) {
      RenderEffect.createColorFilterEffect(
        ColorMatrixColorFilter(BlurMaterialMath.saturationMatrix(spec.saturation)),
      )
    } else {
      null
    }

    for (i in 0 until bandCount) {
      val bandRadius = peakRadius * BAND_WEIGHTS[i]
      if (bandRadius <= 0.01f) continue

      val bandNode = nodes[i] ?: RenderNode("HanzioProgressiveBand$i").also { nodes[i] = it }
      bandNode.setPosition(0, 0, nodeW, nodeH)
      val bandCanvas = bandNode.beginRecording(nodeW, nodeH)
      try {
        bandCanvas.drawRenderNode(node)
      } finally {
        bandNode.endRecording()
      }

      val blurEffect = RenderEffect.createBlurEffect(bandRadius, bandRadius, Shader.TileMode.CLAMP)
      bandNode.setRenderEffect(
        if (satEffect != null) RenderEffect.createChainEffect(satEffect, blurEffect) else blurEffect,
      )

      val layer = canvas.saveLayer(0f, 0f, w, h, null)
      val scaleSave = canvas.save()
      if (nodeScale > 1) {
        canvas.scale(nodeScale.toFloat(), nodeScale.toFloat())
      }
      canvas.drawRenderNode(bandNode)
      canvas.restoreToCount(scaleSave)

      val bandThreshold = i.toFloat() / bandCount.toFloat()
      maskPaint.shader = ProgressiveMaskFactory.createMaskShader(w, h, direction, offset, bandThreshold)
      canvas.drawRect(0f, 0f, w, h, maskPaint)
      canvas.restoreToCount(layer)
    }
  }

  override fun softwareBlurRadius(scale: Int): Int {
    val spec = currentSpec()
    return (spec.sigmaPx / scale).roundToInt().coerceIn(0, 25)
  }

  override fun drawSoftwareBitmap(canvas: Canvas, bitmap: Bitmap, dst: Rect) {
    val w = width.toFloat()
    val h = height.toFloat()
    val offset = startOffset.toFloat().coerceIn(0f, 1f)
    val layer = canvas.saveLayer(0f, 0f, w, h, null)
    canvas.drawBitmap(bitmap, null, dst, null)
    maskPaint.shader = ProgressiveMaskFactory.createMaskShader(w, h, direction, offset, 0f)
    canvas.drawRect(0f, 0f, w, h, maskPaint)
    canvas.restoreToCount(layer)
  }

  override fun drawBackdropForeground(canvas: Canvas) {
    // Progressive tint matching iOS tint ramp (fades in across blurAmount 0..10).
    val tintScale = (blurAmount.toFloat() / 10f).coerceIn(0f, 1f)
    val fullTint = rgbaDoubleToArgbInt(materialTintRgba)
    val tintAlpha = (Color.alpha(fullTint) * tintScale * 0.35f).roundToInt().coerceIn(0, 255)
    drawFill(canvas, (tintAlpha shl 24) or (fullTint and 0x00FFFFFF), fades = true)

    overlayColorRgba?.let { drawFill(canvas, rgbaDoubleToArgbInt(it), fades = fadeOverlay) }
  }

  private fun drawFill(canvas: Canvas, color: Int, fades: Boolean) {
    if (Color.alpha(color) == 0) return
    val w = width.toFloat()
    val h = height.toFloat()
    fillPaint.color = color
    if (!fades) {
      canvas.drawRect(0f, 0f, w, h, fillPaint)
      return
    }
    val layer = canvas.saveLayer(0f, 0f, w, h, null)
    canvas.drawRect(0f, 0f, w, h, fillPaint)
    val offset = startOffset.toFloat().coerceIn(0f, 1f)
    maskPaint.shader = ProgressiveMaskFactory.createMaskShader(w, h, direction, offset, 0f)
    canvas.drawRect(0f, 0f, w, h, maskPaint)
    canvas.restoreToCount(layer)
  }
}

class HybridHanzioProgressiveBlurView private constructor(
  private val hostView: ProgressiveBackdropView,
  override val nativeState: ViewState,
) : HybridHanzioProgressiveBlurViewSpec(), NativeView, ViewOperations by nativeState {
  override var blurType: String = "regular"

  override var blurAmount: Double = 20.0
    set(value) {
      field = value
      hostView.blurAmount = value
    }

  override var blurRadius: Double? = null
    set(value) {
      field = value
      hostView.blurRadiusDp = value
    }

  override var direction: String = "blurredTopClearBottom"
    set(value) {
      field = value
      hostView.direction = value
    }

  override var startOffset: Double = 0.0
    set(value) {
      field = value
      hostView.startOffset = value
    }

  override var downsampleFactor: Double = 4.0
    set(value) {
      field = value
      hostView.downsample = value.roundToInt()
    }

  override var reducedTransparencyFallbackColor: Double = 0xFFFFFFFF.toDouble()

  override var overlayColor: Double? = null
    set(value) {
      field = value
      hostView.overlayColorRgba = value
    }

  override var fadeOverlay: Boolean = false
    set(value) {
      field = value
      hostView.fadeOverlay = value
    }

  override var materialTint: Double = 0.0
    set(value) {
      field = value
      hostView.materialTintRgba = value
    }

  override var materialSaturation: Double = 1.0
    set(value) {
      field = value
      hostView.materialSaturation = value
    }

  override var materialRadius: Double = 20.0
    set(value) {
      field = value
      hostView.materialRadius = value
    }

  override var colorScheme: String = "system"

  init {
    nativeState.bind(this)
  }

  companion object : HybridHanzioProgressiveBlurViewSpec.Companion {
    override fun constructor(): HybridHanzioProgressiveBlurView {
      val view = ProgressiveBackdropView(AndroidHost.context)
      return HybridHanzioProgressiveBlurView(view, ViewState(view))
    }
  }
}

// MARK: - LiquidGlassView (Android 13+ AGSL RuntimeShader + fallback blur)

internal class LiquidGlassBackdropView(context: Context) : BackdropHostView(context) {
  companion object {
    private const val REFRACTION_HEIGHT_DP = 16f
    private const val REFRACTION_OFFSET_DP = 40f
    private const val DISPERSION = 0.35f
    private const val DEPTH_EFFECT = 0.3f
    private const val CLEAR_BLUR_RADIUS = 4f
    private const val REGULAR_BLUR_RADIUS = 18f
    private const val PRESS_SCALE = 1.02f
  }

  private val fillPaint = Paint()
  private var liquidShader: RuntimeShader? = null
  private var shaderFailed = false
  private var isPressedScaleActive = false

  var glassType: String = "clear"
    set(value) {
      field = value
      if (value == "none") resetPressScale()
      markBackdropDirty()
    }

  var glassTintColorRgba: Double? = null
    set(value) {
      field = value
      invalidate()
    }

  var glassOpacity: Double = 1.0
    set(value) {
      field = value
      invalidate()
    }

  var isInteractiveGlass: Boolean = true
    set(value) {
      field = value
      if (!value) resetPressScale()
    }

  var fallbackBlurAmount: Double = 14.0
    set(value) {
      field = value
      markBackdropDirty()
    }

  var materialTintRgba: Double = 0.0
    set(value) {
      field = value
      invalidate()
    }

  var materialSaturation: Double = 1.0
    set(value) {
      field = value
      invalidate()
    }

  var materialRadius: Double = 22.0
    set(value) {
      field = value
      invalidate()
    }

  private val isNativeGlassSupported: Boolean
    get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !shaderFailed

  // AGSL lens geometry uniforms are in view pixels, so capture at 1x on API 33+.
  override val captureScale: Int
    get() = if (isNativeGlassSupported) 1 else 4

  override fun hasActiveEffect(): Boolean = glassType != "none"

  private fun dpToPx(dp: Float): Float =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, dp, resources.displayMetrics)

  @RequiresApi(Build.VERSION_CODES.TIRAMISU)
  private fun ensureShader(): RuntimeShader? {
    if (shaderFailed) return null
    liquidShader?.let { return it }
    return try {
      RuntimeShader(LIQUID_GLASS_AGSL).also { liquidShader = it }
    } catch (_: Throwable) {
      shaderFailed = true
      null
    }
  }

  @RequiresApi(Build.VERSION_CODES.S)
  override fun createRenderEffect(nodeScale: Int): RenderEffect {
    if (glassType == "none") {
      return RenderEffect.createOffsetEffect(0f, 0f)
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      val shader = ensureShader()
      if (shader != null) {
        return createLiquidGlassEffect33(shader)
      }
    }

    // Android 12 (API 31-32) or shader compilation failure: frosted blur fallback.
    val spec = BlurMaterialMath.drawSpec(
      blurAmount = fallbackBlurAmount,
      materialRadiusDp = materialRadius,
      materialTintRgba = materialTintRgba,
      materialSaturation = materialSaturation,
      density = resources.displayMetrics.density,
    )
    val radius = BlurMaterialMath.nodeEffectRadius(spec.sigmaPx, nodeScale)
    return if (radius > 0f) {
      RenderEffect.createBlurEffect(radius, radius, Shader.TileMode.CLAMP)
    } else {
      RenderEffect.createOffsetEffect(0f, 0f)
    }
  }

  @RequiresApi(Build.VERSION_CODES.TIRAMISU)
  private fun createLiquidGlassEffect33(shader: RuntimeShader): RenderEffect {
    val w = width.toFloat().coerceAtLeast(1f)
    val h = height.toFloat().coerceAtLeast(1f)
    val maxR = min(w, h) / 2f
    val corners = readCornerRadiiPx()
    val rTL = corners[0].coerceIn(0f, maxR)
    val rTR = corners[1].coerceIn(0f, maxR)
    val rBR = corners[2].coerceIn(0f, maxR)
    val rBL = corners[3].coerceIn(0f, maxR)

    val tintArgb = glassTintColorRgba?.let(::rgbaDoubleToArgbInt) ?: Color.TRANSPARENT
    val opacity = glassOpacity.toFloat().coerceIn(0f, 1f)
    val effectiveAlpha = (Color.alpha(tintArgb) / 255f) * opacity

    shader.setFloatUniform("size", w, h)
    shader.setFloatUniform("offset", 0f, 0f)
    shader.setFloatUniform("cornerRadii", rTL, rTR, rBR, rBL)
    shader.setFloatUniform("refractionHeight", dpToPx(REFRACTION_HEIGHT_DP))
    shader.setFloatUniform("refractionAmount", -dpToPx(REFRACTION_OFFSET_DP))
    shader.setFloatUniform("depthEffect", DEPTH_EFFECT)
    shader.setFloatUniform("chromaticAberration", DISPERSION)
    shader.setFloatUniform("contrast", 0f)
    shader.setFloatUniform("whitePoint", 0f)
    shader.setFloatUniform("chromaMultiplier", 1f)
    shader.setFloatUniform(
      "tintColor",
      Color.red(tintArgb) / 255f,
      Color.green(tintArgb) / 255f,
      Color.blue(tintArgb) / 255f,
    )
    shader.setFloatUniform("tintAlpha", effectiveAlpha)

    val shaderEffect = RenderEffect.createRuntimeShaderEffect(shader, "content")
    val blurRadiusDp = if (glassType.equals("regular", ignoreCase = true)) {
      REGULAR_BLUR_RADIUS
    } else {
      CLEAR_BLUR_RADIUS
    }
    val blurRadiusPx = dpToPx(blurRadiusDp)
    val blurEffect = RenderEffect.createBlurEffect(blurRadiusPx, blurRadiusPx, Shader.TileMode.CLAMP)
    return RenderEffect.createChainEffect(shaderEffect, blurEffect)
  }

  override fun softwareBlurRadius(scale: Int): Int {
    val spec = BlurMaterialMath.drawSpec(
      blurAmount = fallbackBlurAmount,
      materialRadiusDp = materialRadius,
      materialTintRgba = materialTintRgba,
      materialSaturation = materialSaturation,
      density = resources.displayMetrics.density,
    )
    return (spec.sigmaPx / scale).roundToInt().coerceIn(0, 25)
  }

  override fun drawBackdropForeground(canvas: Canvas) {
    // On API 33+ the tint is blended inside the AGSL shader; on fallback paths draw it explicitly.
    if (isNativeGlassSupported) return

    val spec = BlurMaterialMath.drawSpec(
      blurAmount = fallbackBlurAmount,
      materialRadiusDp = materialRadius,
      materialTintRgba = materialTintRgba,
      materialSaturation = materialSaturation,
      density = resources.displayMetrics.density,
    )
    if (Color.alpha(spec.tintArgb) > 0) {
      fillPaint.color = spec.tintArgb
      canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), fillPaint)
    }

    glassTintColorRgba?.let { rgba ->
      val tint = rgbaDoubleToArgbInt(rgba)
      val alpha = (Color.alpha(tint) * glassOpacity.toFloat().coerceIn(0f, 1f)).roundToInt().coerceIn(0, 255)
      if (alpha > 0) {
        fillPaint.color = (alpha shl 24) or (tint and 0x00FFFFFF)
        canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), fillPaint)
      }
    }
  }

  override fun getAccessibilityClassName(): CharSequence =
    if (hasOnClickListeners()) Button::class.java.name else super.getAccessibilityClassName()

  override fun onDetachedFromWindow() {
    resetPressScale()
    super.onDetachedFromWindow()
  }

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    val handled = super.dispatchTouchEvent(event)
    if (isInteractiveGlass && glassType != "none") {
      when (event.actionMasked) {
        // Only scale on ACTION_DOWN when the gesture was actually claimed so ACTION_UP/CANCEL is guaranteed.
        MotionEvent.ACTION_DOWN -> if (handled) animatePress(true)
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> if (isPressedScaleActive) animatePress(false)
      }
    }
    return handled
  }

  private fun animatePress(pressed: Boolean) {
    isPressedScaleActive = pressed
    val target = if (pressed) PRESS_SCALE else 1f
    animate()
      .scaleX(target)
      .scaleY(target)
      .setDuration(if (pressed) 120L else 180L)
      .start()
  }

  private fun resetPressScale() {
    if (!isPressedScaleActive) return
    isPressedScaleActive = false
    animate().cancel()
    scaleX = 1f
    scaleY = 1f
  }
}

class HybridHanzioLiquidGlassView private constructor(
  private val hostView: LiquidGlassBackdropView,
  override val nativeState: ViewState,
) : HybridHanzioLiquidGlassViewSpec(), NativeView, ViewOperations by nativeState {
  override var glassType: String = "clear"
    set(value) {
      field = value
      hostView.glassType = value
    }

  override var glassTintColor: Double? = null
    set(value) {
      field = value
      hostView.glassTintColorRgba = value
    }

  override var glassOpacity: Double = 1.0
    set(value) {
      field = value
      hostView.glassOpacity = value
    }

  override var isInteractive: Boolean = true
    set(value) {
      field = value
      hostView.isInteractiveGlass = value
    }

  override var reducedTransparencyFallbackColor: Double = 0xFFFFFFFF.toDouble()
  override var ignoreSafeArea: Boolean = true
  override var colorScheme: String = "system"
  override var animated: Boolean = true
  override var animationDuration: Double? = null
  override var fallbackBlurType: String = "systemUltraThinMaterialLight"

  override var fallbackBlurAmount: Double = 14.0
    set(value) {
      field = value
      hostView.fallbackBlurAmount = value
    }

  override var materialTint: Double = 0.0
    set(value) {
      field = value
      hostView.materialTintRgba = value
    }

  override var materialSaturation: Double = 1.0
    set(value) {
      field = value
      hostView.materialSaturation = value
    }

  override var materialRadius: Double = 22.0
    set(value) {
      field = value
      hostView.materialRadius = value
    }

  override var accessibilityTitle: String = ""
    set(value) {
      field = value
      hostView.contentDescription = value.ifEmpty { null }
    }

  init {
    nativeState.bind(this)
  }

  override fun setOnPress(listener: Callback<() -> Unit>?) {
    hostView.setOnClickListener(listener?.let { onPress -> View.OnClickListener { onPress.callOnUI() } })
    hostView.isClickable = listener != null
  }

  companion object : HybridHanzioLiquidGlassViewSpec.Companion {
    override fun constructor(): HybridHanzioLiquidGlassView {
      val view = LiquidGlassBackdropView(AndroidHost.context)
      return HybridHanzioLiquidGlassView(view, ViewState(view))
    }
  }
}

// MARK: - LiquidGlassContainer (transparent NitroViewGroup on Android)

class HybridHanzioLiquidGlassContainer private constructor(
  override val nativeState: ViewState,
) : HybridHanzioLiquidGlassContainerSpec(), NativeView, ViewOperations by nativeState {
  override var spacing: Double = 0.0

  init {
    nativeState.bind(this)
  }

  companion object : HybridHanzioLiquidGlassContainerSpec.Companion {
    override fun constructor(): HybridHanzioLiquidGlassContainer {
      val view = NitroViewGroup(AndroidHost.context)
      return HybridHanzioLiquidGlassContainer(ViewState(view))
    }
  }
}
