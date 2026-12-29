package com.margelo.nitro.hanzio.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callAndForget
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

class HybridHanzioBarChartView
private constructor(
  private val chartView: HanzioBarChartCanvasView,
  override val nativeState: ViewState,
) : HybridHanzioBarChartViewSpec(), NativeView, ViewOperations by nativeState {
  private var appliedDataJson = ""
  private var appliedSelectedIndex = -2.0
  private var appliedGridColor = ""
  private var appliedRuleColor = ""

  override var dataJson: String = ""
  override var selectedIndex: Double = -1.0
  override var gridColor: String = ""
  override var ruleColor: String = ""

  override fun afterUpdate() {
    nativeState.afterUpdate()
    if (dataJson != appliedDataJson || gridColor != appliedGridColor || ruleColor != appliedRuleColor) {
      appliedDataJson = dataJson
      appliedGridColor = gridColor
      appliedRuleColor = ruleColor
      chartView.update(dataJson, gridColor, ruleColor)
    }
    if (selectedIndex != appliedSelectedIndex) {
      appliedSelectedIndex = selectedIndex
      chartView.applyExternalSelection(selectedIndex.toInt())
    }
  }

  override fun setOnSelectIndex(listener: Callback<(index: Double) -> Unit>?) {
    chartView.onSelectIndex = listener
  }

  init {
    nativeState.bind(this)
  }

  companion object : HybridHanzioBarChartViewSpec.Companion {
    override fun constructor(): HybridHanzioBarChartView {
      val view = HanzioBarChartCanvasView(AndroidHost.context)
      return HybridHanzioBarChartView(view, ViewState(view))
    }
  }
}

private data class HanzioChartSegment(val value: Double, val color: Int)
private data class HanzioChartBucket(val segments: List<HanzioChartSegment>)

private class HanzioBarChartCanvasView(context: Context) : View(context) {
  private val density = resources.displayMetrics.density
  private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop.toFloat()

  private val barPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val gridPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeWidth = max(1f, density)
    color = 0x33888888
  }
  private val rulePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeWidth = max(1f, density)
    color = 0xAA888888.toInt()
    pathEffect = DashPathEffect(floatArrayOf(4f * density, 4f * density), 0f)
  }
  private val rect = RectF()
  private val topBarPath = Path()
  private val topRadii = FloatArray(8)

  private var buckets: List<HanzioChartBucket> = emptyList()
  private var maxValue = 1.0
  private var sections = 4
  private var selectedIndex = -1
  private var downX = 0f
  private var downY = 0f
  private var isScrubbing = false
  private var moved = false
  var onSelectIndex: Callback<(index: Double) -> Unit>? = null

  fun applyExternalSelection(index: Int) {
    val next = if (index in buckets.indices) index else -1
    if (selectedIndex != next) {
      selectedIndex = next
      invalidate()
    }
  }

  fun update(dataJson: String, gridColorHex: String, ruleColorHex: String) {
    parseColorOrNull(gridColorHex)?.let { gridPaint.color = it }
    parseColorOrNull(ruleColorHex)?.let { rulePaint.color = it }

    val parsed = ArrayList<HanzioChartBucket>()
    var peak = 0.0
    var explicitMax = 0.0
    var parsedSections = 4
    runCatching {
      val obj = JSONObject(dataJson)
      explicitMax = obj.optDouble("maxValue", 0.0)
      parsedSections = max(1, obj.optInt("sections", 4))
      val arr = obj.optJSONArray("buckets")
      if (arr != null) {
        for (i in 0 until arr.length()) {
          val b = arr.getJSONObject(i)
          val segsArr = b.optJSONArray("segments")
          val segs = ArrayList<HanzioChartSegment>()
          var total = 0.0
          if (segsArr != null) {
            for (j in 0 until segsArr.length()) {
              val s = segsArr.getJSONObject(j)
              val v = s.optDouble("value", 0.0)
              if (v > 0.0) {
                total += v
                segs.add(
                  HanzioChartSegment(
                    value = v,
                    color = parseColorOrNull(s.optString("color")) ?: Color.GRAY,
                  ),
                )
              }
            }
          }
          if (total > peak) peak = total
          parsed.add(HanzioChartBucket(segs))
        }
      }
    }

    buckets = parsed
    maxValue = max(max(explicitMax, peak), 1.0)
    sections = parsedSections
    if (selectedIndex >= parsed.size) selectedIndex = -1
    invalidate()
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val w = width.toFloat()
    val h = height.toFloat()
    if (w <= 0f || h <= 0f) return

    // Horizontal gridlines
    val gridBaseColor = gridPaint.color
    val gridBaseAlpha = Color.alpha(gridBaseColor)
    for (i in 0..sections) {
      val y = (h / sections.toFloat()) * i.toFloat()
      val drawY = y.coerceIn(0.5f, h - 0.5f)
      gridPaint.alpha = if (i == sections) (gridBaseAlpha * 0.9f).toInt() else (gridBaseAlpha * 0.5f).toInt()
      canvas.drawLine(0f, drawY, w, drawY, gridPaint)
    }
    gridPaint.color = gridBaseColor

    val count = buckets.size
    if (count == 0) return

    val slotWidth = w / count.toFloat()
    val barWidth = max(3f * density, min(28f * density, slotWidth * 0.64f))
    val cornerRadius = min(5f * density, barWidth * 0.5f)
    topRadii[0] = cornerRadius
    topRadii[1] = cornerRadius
    topRadii[2] = cornerRadius
    topRadii[3] = cornerRadius
    topRadii[4] = 0f
    topRadii[5] = 0f
    topRadii[6] = 0f
    topRadii[7] = 0f

    if (selectedIndex in 0 until count) {
      val centerX = (selectedIndex + 0.5f) * slotWidth
      canvas.drawLine(centerX, 0f, centerX, h, rulePaint)
    }

    for (i in 0 until count) {
      val segs = buckets[i].segments
      if (segs.isEmpty()) continue
      val left = i * slotWidth + (slotWidth - barWidth) * 0.5f
      val right = left + barWidth
      val dimmed = selectedIndex >= 0 && selectedIndex != i
      var bottom = h
      val minSegH = 2f * density
      for (segIndex in segs.indices) {
        val seg = segs[segIndex]
        val rawH = ((seg.value / maxValue) * h.toDouble()).toFloat()
        val segH = max(minSegH, rawH)
        val top = max(0f, bottom - segH)
        barPaint.color = seg.color
        barPaint.alpha = if (dimmed) 90 else 255
        rect.set(left, top, right, bottom)
        if (segIndex == segs.lastIndex && cornerRadius > 0.5f) {
          topBarPath.reset()
          topBarPath.addRoundRect(rect, topRadii, Path.Direction.CW)
          canvas.drawPath(topBarPath, barPaint)
        } else {
          canvas.drawRect(rect, barPaint)
        }
        bottom = top
      }
    }
  }

  private fun indexAt(x: Float): Int {
    if (buckets.isEmpty() || width <= 0) return -1
    val ratio = (x / width.toFloat()).coerceIn(0f, 0.9999f)
    return max(0, min(buckets.size - 1, floor(ratio * buckets.size).toInt()))
  }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    if (buckets.isEmpty() || width <= 0) return false
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        downX = event.x
        downY = event.y
        isScrubbing = false
        moved = false
        return true
      }
      MotionEvent.ACTION_MOVE -> {
        val dx = abs(event.x - downX)
        val dy = abs(event.y - downY)
        if (dx > touchSlop || dy > touchSlop) moved = true
        if (!isScrubbing && dx > touchSlop && dx >= dy) {
          isScrubbing = true
          parent?.requestDisallowInterceptTouchEvent(true)
        }
        if (isScrubbing) {
          val idx = indexAt(event.x)
          if (idx >= 0 && idx != selectedIndex) {
            selectedIndex = idx
            performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
            invalidate()
            onSelectIndex?.callAndForget(idx.toDouble())
          }
          return true
        }
        return false
      }
      MotionEvent.ACTION_UP -> {
        parent?.requestDisallowInterceptTouchEvent(false)
        if (!isScrubbing && !moved) {
          val tapped = indexAt(event.x)
          if (tapped >= 0) {
            val next = if (selectedIndex == tapped) -1 else tapped
            selectedIndex = next
            performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
            invalidate()
            onSelectIndex?.callAndForget(next.toDouble())
          }
        }
        isScrubbing = false
        moved = false
        return true
      }
      MotionEvent.ACTION_CANCEL -> {
        parent?.requestDisallowInterceptTouchEvent(false)
        isScrubbing = false
        moved = false
        return true
      }
    }
    return super.onTouchEvent(event)
  }
}
