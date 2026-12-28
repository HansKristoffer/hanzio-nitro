package com.margelo.nitro.hanzio.blur

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Shader
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/** Converts Nitro's unsigned `0xRRGGBBAA` Double into an Android `0xAARRGGBB` color Int. */
internal fun rgbaDoubleToArgbInt(rgba: Double): Int {
  if (!rgba.isFinite()) return 0
  val value = rgba.toLong().coerceIn(0L, 0xFFFFFFFFL)
  val r = ((value ushr 24) and 0xFFL).toInt()
  val g = ((value ushr 16) and 0xFFL).toInt()
  val b = ((value ushr 8) and 0xFFL).toInt()
  val a = (value and 0xFFL).toInt()
  return (a shl 24) or (r shl 16) or (g shl 8) or b
}

internal data class MaterialDrawSpec(
  val sigmaPx: Float,
  val tintArgb: Int,
  val saturation: Float,
)

/** Calibrated iOS-matching material math for Android blur views. */
internal object BlurMaterialMath {
  private const val MAX_AMOUNT = 100f
  private const val LUMA_R = 0.2126f
  private const val LUMA_G = 0.7152f
  private const val LUMA_B = 0.0722f
  private const val DOWNSAMPLE_BLUR_NODE_PX = 0.58f
  private const val MIN_EFFECT_RADIUS = 0.001f

  fun fraction(amount: Double): Float {
    if (!amount.isFinite()) return 1f
    return (amount.toFloat().coerceIn(0f, MAX_AMOUNT)) / MAX_AMOUNT
  }

  fun drawSpec(
    blurAmount: Double,
    materialRadiusDp: Double,
    materialTintRgba: Double,
    materialSaturation: Double,
    density: Float,
    blurRadiusDp: Double? = null,
  ): MaterialDrawSpec {
    val f = fraction(blurAmount)
    val radiusDp = if (materialRadiusDp.isFinite() && materialRadiusDp >= 0.0) {
      materialRadiusDp.toFloat()
    } else {
      20f
    }
    val sigmaPx = (blurRadiusDp?.toFloat() ?: (f * radiusDp)) * density

    val fullTint = rgbaDoubleToArgbInt(materialTintRgba)
    val scaledAlpha = (Color.alpha(fullTint) * f).roundToInt().coerceIn(0, 255)
    val tintArgb = (scaledAlpha shl 24) or (fullTint and 0x00FFFFFF)

    val fullSat = if (materialSaturation.isFinite() && materialSaturation >= 0.0) {
      materialSaturation.toFloat()
    } else {
      1f
    }
    val saturation = 1f + f * (fullSat - 1f)
    return MaterialDrawSpec(sigmaPx, tintArgb, saturation)
  }

  /** Rec. 709 saturation 4x5 ColorMatrix keeping neutral grays unchanged. */
  fun saturationMatrix(s: Float): FloatArray {
    val r = LUMA_R * (1f - s)
    val g = LUMA_G * (1f - s)
    val b = LUMA_B * (1f - s)
    return floatArrayOf(
      r + s, g, b, 0f, 0f,
      r, g + s, b, 0f, 0f,
      r, g, b + s, 0f, 0f,
      0f, 0f, 0f, 1f, 0f,
    )
  }

  /** Converts a target view-space Gaussian sigma into a RenderEffect blur radius at `scale`. */
  fun nodeEffectRadius(targetPx: Float, scale: Int): Float {
    if (targetPx <= 0f || targetPx / scale <= 0.5f) return 0f
    val downsampleBlur = if (scale > 1) DOWNSAMPLE_BLUR_NODE_PX * scale else 0f
    val gaussianPx = sqrt(max(0f, targetPx * targetPx - downsampleBlur * downsampleBlur))
    return max(gaussianPx / scale, MIN_EFFECT_RADIUS)
  }
}

/** Builds alpha-mask `LinearGradient`s matching iOS `HanzioProgressiveBlurHostView` directions. */
internal object ProgressiveMaskFactory {
  fun createMaskShader(
    width: Float,
    height: Float,
    direction: String,
    startOffset: Float,
    bandThreshold: Float,
  ): LinearGradient {
    val offset = startOffset.coerceIn(0f, 1f)
    val opaque = Color.BLACK
    val clear = Color.TRANSPARENT

    return when (direction) {
      "blurredBottomClearTop" ->
        singleEdgeShader(0f, height, 0f, 0f, opaque, clear, offset, bandThreshold)

      "blurredLeftToClearRight" ->
        singleEdgeShader(0f, 0f, width, 0f, opaque, clear, offset, bandThreshold)

      "blurredRightToClearLeft" ->
        singleEdgeShader(width, 0f, 0f, 0f, opaque, clear, offset, bandThreshold)

      "blurredCenterClearTopAndBottom" -> {
        val inset = min(0.3f, offset)
        val fadeWidth = 0.2f
        val innerShift = bandThreshold * 0.14f
        val s0 = min(0.49f, inset + innerShift)
        val s1 = min(0.5f, s0 + fadeWidth)
        val s2 = max(0.5f, 1f - s1)
        val s3 = max(0.51f, 1f - s0)
        LinearGradient(
          0f, 0f, 0f, height,
          intArrayOf(clear, opaque, opaque, clear),
          floatArrayOf(s0, s1, s2, s3),
          Shader.TileMode.CLAMP,
        )
      }

      "blurredTopAndBottomClearCenter" -> {
        val plateau = min(0.3f, offset)
        val fadeWidth = 0.2f * (1f - bandThreshold * 0.55f)
        val topEnd = min(0.48f, plateau + fadeWidth)
        val bottomStart = max(0.52f, 1f - topEnd)
        val bottomPlateau = max(bottomStart, 1f - plateau)
        LinearGradient(
          0f, 0f, 0f, height,
          intArrayOf(opaque, opaque, clear, clear, opaque, opaque),
          floatArrayOf(0f, plateau, topEnd, bottomStart, bottomPlateau, 1f),
          Shader.TileMode.CLAMP,
        )
      }

      else -> // "blurredTopClearBottom"
        singleEdgeShader(0f, 0f, 0f, height, opaque, clear, offset, bandThreshold)
    }
  }

  private fun singleEdgeShader(
    x0: Float,
    y0: Float,
    x1: Float,
    y1: Float,
    opaque: Int,
    clear: Int,
    startOffset: Float,
    bandThreshold: Float,
  ): LinearGradient {
    val remaining = max(0f, 1f - startOffset)
    val clearStop = max(startOffset, 1f - remaining * bandThreshold * 0.72f)
    val plateauStop = min(clearStop, startOffset + remaining * (1f - bandThreshold) * 0.08f)
    return LinearGradient(
      x0, y0, x1, y1,
      intArrayOf(opaque, opaque, clear),
      floatArrayOf(0f, plateauStop, clearStop),
      Shader.TileMode.CLAMP,
    )
  }
}

/**
 * Zero-dependency pure-Kotlin StackBlur fallback for Android 11 and earlier (API < 31).
 * Operates in-place on a downsampled ARGB_8888 bitmap.
 */
internal object FallbackStackBlur {
  fun blurInPlace(bitmap: Bitmap, radiusInput: Int) {
    val radius = radiusInput.coerceIn(1, 25)
    val w = bitmap.width
    val h = bitmap.height
    if (w <= 1 || h <= 1) return

    val pix = IntArray(w * h)
    bitmap.getPixels(pix, 0, w, 0, 0, w, h)

    val wm = w - 1
    val hm = h - 1
    val wh = w * h
    val div = radius + radius + 1

    val r = IntArray(wh)
    val g = IntArray(wh)
    val b = IntArray(wh)
    val vmin = IntArray(max(w, h))

    var divsum = (div + 1) shr 1
    divsum *= divsum
    val dv = IntArray(256 * divsum)
    for (i in dv.indices) {
      dv[i] = i / divsum
    }

    val stack = Array(div) { IntArray(3) }
    val r1 = radius + 1
    var yw = 0
    var yi = 0

    for (y in 0 until h) {
      var rinsum = 0
      var ginsum = 0
      var binsum = 0
      var routsum = 0
      var goutsum = 0
      var boutsum = 0
      var rsum = 0
      var gsum = 0
      var bsum = 0

      for (i in -radius..radius) {
        val p = pix[yi + min(wm, max(i, 0))]
        val sir = stack[i + radius]
        sir[0] = (p and 0xff0000) shr 16
        sir[1] = (p and 0x00ff00) shr 8
        sir[2] = p and 0x0000ff
        val rbs = r1 - abs(i)
        rsum += sir[0] * rbs
        gsum += sir[1] * rbs
        bsum += sir[2] * rbs
        if (i > 0) {
          rinsum += sir[0]
          ginsum += sir[1]
          binsum += sir[2]
        } else {
          routsum += sir[0]
          goutsum += sir[1]
          boutsum += sir[2]
        }
      }
      var stackpointer = radius

      for (x in 0 until w) {
        r[yi] = dv[rsum]
        g[yi] = dv[gsum]
        b[yi] = dv[bsum]

        rsum -= routsum
        gsum -= goutsum
        bsum -= boutsum

        val stackstart = stackpointer - radius + div
        var sir = stack[stackstart % div]
        routsum -= sir[0]
        goutsum -= sir[1]
        boutsum -= sir[2]

        if (y == 0) {
          vmin[x] = min(x + radius + 1, wm)
        }
        val p = pix[yw + vmin[x]]
        sir[0] = (p and 0xff0000) shr 16
        sir[1] = (p and 0x00ff00) shr 8
        sir[2] = p and 0x0000ff

        rinsum += sir[0]
        ginsum += sir[1]
        binsum += sir[2]
        rsum += rinsum
        gsum += ginsum
        bsum += binsum

        stackpointer = (stackpointer + 1) % div
        sir = stack[stackpointer % div]
        routsum += sir[0]
        goutsum += sir[1]
        boutsum += sir[2]
        rinsum -= sir[0]
        ginsum -= sir[1]
        binsum -= sir[2]

        yi++
      }
      yw += w
    }

    for (x in 0 until w) {
      var rinsum = 0
      var ginsum = 0
      var binsum = 0
      var routsum = 0
      var goutsum = 0
      var boutsum = 0
      var rsum = 0
      var gsum = 0
      var bsum = 0
      var yp = -radius * w

      for (i in -radius..radius) {
        yi = max(0, yp) + x
        val sir = stack[i + radius]
        sir[0] = r[yi]
        sir[1] = g[yi]
        sir[2] = b[yi]
        val rbs = r1 - abs(i)
        rsum += r[yi] * rbs
        gsum += g[yi] * rbs
        bsum += b[yi] * rbs
        if (i > 0) {
          rinsum += sir[0]
          ginsum += sir[1]
          binsum += sir[2]
        } else {
          routsum += sir[0]
          goutsum += sir[1]
          boutsum += sir[2]
        }
        if (i < hm) {
          yp += w
        }
      }
      yi = x
      var stackpointer = radius
      for (y in 0 until h) {
        pix[yi] = (0xff000000.toInt() and pix[yi]) or (dv[rsum] shl 16) or (dv[gsum] shl 8) or dv[bsum]

        rsum -= routsum
        gsum -= goutsum
        bsum -= boutsum

        val stackstart = stackpointer - radius + div
        var sir = stack[stackstart % div]
        routsum -= sir[0]
        goutsum -= sir[1]
        boutsum -= sir[2]

        if (x == 0) {
          vmin[y] = min(y + r1, hm) * w
        }
        val p = x + vmin[y]
        sir[0] = r[p]
        sir[1] = g[p]
        sir[2] = b[p]

        rinsum += sir[0]
        ginsum += sir[1]
        binsum += sir[2]
        rsum += rinsum
        gsum += ginsum
        bsum += binsum

        stackpointer = (stackpointer + 1) % div
        sir = stack[stackpointer]
        routsum += sir[0]
        goutsum += sir[1]
        boutsum += sir[2]
        rinsum -= sir[0]
        ginsum -= sir[1]
        binsum -= sir[2]

        yi += w
      }
    }

    bitmap.setPixels(pix, 0, w, 0, 0, w, h)
  }
}

/**
 * MIT License
 *
 * Copyright (c) 2025 QmDeve
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 *
 * Project: AndroidLiquidGlassView (https://github.com/QmDeve/AndroidLiquidGlassView)
 * Author: QmDeve; Contributors: Donny Yale, Ahmed Sbai
 */
internal const val LIQUID_GLASS_AGSL: String = """
uniform shader content;
uniform float2 size;
uniform float2 offset;
uniform float4 cornerRadii;
uniform float refractionHeight;
uniform float refractionAmount;
uniform float depthEffect;
uniform float chromaticAberration;

uniform float contrast;
uniform float whitePoint;
uniform float chromaMultiplier;

uniform float3 tintColor;
uniform float tintAlpha;

const half3 rgbToY = half3(0.2126, 0.7152, 0.0722);

float radiusAt(float2 coord, float4 radii) {
    if (coord.x >= 0.0) {
        if (coord.y <= 0.0) return radii.y;
        else return radii.z;
    } else {
        if (coord.y <= 0.0) return radii.x;
        else return radii.w;
    }
}

float sdRoundedRect(float2 coord, float2 halfSize, float radius) {
    float2 cornerCoord = abs(coord) - (halfSize - float2(radius));
    float outside = length(max(cornerCoord, 0.0)) - radius;
    float inside = min(max(cornerCoord.x, cornerCoord.y), 0.0);
    return outside + inside;
}

float safeSign(float value) {
    return value < 0.0 ? -1.0 : 1.0;
}

float2 safeNormalize(float2 value, float2 fallback) {
    float len = length(value);
    if (len > 0.001) {
        return value / len;
    }
    return fallback;
}

float2 gradSdRoundedRect(float2 coord, float2 halfSize, float radius) {
    float2 cornerCoord = abs(coord) - (halfSize - float2(radius));
    if (cornerCoord.x >= 0.0 || cornerCoord.y >= 0.0) {
        float2 outside = max(cornerCoord, 0.0);
        float outsideLength = length(outside);
        if (outsideLength > 0.001) {
            return sign(coord) * (outside / outsideLength);
        }
        float useX = step(cornerCoord.y, cornerCoord.x);
        return float2(
            useX * safeSign(coord.x),
            (1.0 - useX) * safeSign(coord.y)
        );
    } else {
        float gradX = step(cornerCoord.y, cornerCoord.x);
        return sign(coord) * float2(gradX, 1.0 - gradX);
    }
}

float circleMap(float x) {
    return 1.0 - sqrt(1.0 - x * x);
}

half4 saturateColor(half4 color, float amount) {
    half3 lin = toLinearSrgb(color.rgb);
    float y = dot(lin, rgbToY);
    half3 gray = half3(y);
    half3 sat = fromLinearSrgb(mix(gray, lin, amount));
    return half4(sat, color.a);
}

half4 main(float2 coord) {
    float2 halfSize = size * 0.5;
    float2 centeredCoord = (coord + offset) - halfSize;
    float radius = radiusAt(centeredCoord, cornerRadii);

    float sd = sdRoundedRect(centeredCoord, halfSize, radius);
    if (-sd >= refractionHeight) {
        half4 baseColor = content.eval(coord);

        baseColor = saturateColor(baseColor, chromaMultiplier);
        float3 target = (whitePoint > 0.0) ? float3(1.0) : float3(0.0);
        baseColor.rgb = mix(baseColor.rgb, target, abs(whitePoint));
        baseColor.rgb = (baseColor.rgb - 0.5) * (1.0 + contrast) + 0.5;

        half3 tintedRGB = mix(baseColor.rgb, tintColor, tintAlpha);
        return half4(tintedRGB, baseColor.a);
    }

    sd = min(sd, 0.0);
    float d = circleMap(1.0 - -sd / refractionHeight) * refractionAmount;
    float smoothRadius = max(radius * 1.5, 30.0);
    float gradRadius = min(smoothRadius, min(halfSize.x, halfSize.y));

    float2 shapeGrad = gradSdRoundedRect(centeredCoord, halfSize, gradRadius);
    float2 depthGrad = safeNormalize(centeredCoord, shapeGrad);
    float2 grad = safeNormalize(shapeGrad + depthEffect * depthGrad, shapeGrad);

    float2 refractedCoord = coord + d * grad;
    float dispersionIntensity = chromaticAberration * ((centeredCoord.x * centeredCoord.y) / (halfSize.x * halfSize.y));
    float2 dispersedCoord = d * grad * dispersionIntensity;

    half4 color = half4(0.0);

    half4 red = content.eval(refractedCoord + dispersedCoord);
    color.r += red.r / 3.5;
    color.a += red.a / 7.0;

    half4 orange = content.eval(refractedCoord + dispersedCoord * (2.0 / 3.0));
    color.r += orange.r / 3.5;
    color.g += orange.g / 7.0;
    color.a += orange.a / 7.0;

    half4 yellow = content.eval(refractedCoord + dispersedCoord * (1.0 / 3.0));
    color.r += yellow.r / 3.5;
    color.g += yellow.g / 3.5;
    color.a += yellow.a / 7.0;

    half4 green = content.eval(refractedCoord);
    color.g += green.g / 3.5;
    color.a += green.a / 7.0;

    half4 cyan = content.eval(refractedCoord - dispersedCoord * (1.0 / 3.0));
    color.g += cyan.g / 3.5;
    color.b += cyan.b / 3.0;
    color.a += cyan.a / 7.0;

    half4 blue = content.eval(refractedCoord - dispersedCoord * (2.0 / 3.0));
    color.b += blue.b / 3.0;
    color.a += blue.a / 7.0;

    half4 purple = content.eval(refractedCoord - dispersedCoord);
    color.r += purple.r / 7.0;
    color.b += purple.b / 3.0;
    color.a += purple.a / 7.0;

    color = saturateColor(color, chromaMultiplier);
    float3 target = (whitePoint > 0.0) ? float3(1.0) : float3(0.0);
    color.rgb = mix(color.rgb, target, abs(whitePoint));
    color.rgb = (color.rgb - 0.5) * (1.0 + contrast) + 0.5;

    half3 tintedRGB = mix(color.rgb, tintColor, tintAlpha);
    return half4(tintedRGB, color.a);
}
"""
