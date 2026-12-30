package com.margelo.nitro.hanzio.ui

import android.app.DatePickerDialog
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.text.Editable
import android.text.InputFilter
import android.text.InputType
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.CalendarView
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.SeekBar
import android.widget.Switch
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callOnUI
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState
import java.text.DateFormat
import java.util.Calendar
import java.util.Date

private const val WRAP = FrameLayout.LayoutParams.WRAP_CONTENT
private const val MATCH = FrameLayout.LayoutParams.MATCH_PARENT

class HybridHanzioRefreshControlView private constructor(
  view: View,
  override val nativeState: ViewState,
) : HybridHanzioRefreshControlViewSpec(), NativeView, ViewOperations by nativeState {
  override var refreshing: Boolean = false
  override var tintColor: String = ""

  init {
    nativeState.bind(this)
    warnUnsupported("RefreshControlView", "never refreshes")
  }

  override fun setOnRefresh(listener: Callback<() -> Unit>?) {}

  companion object : HybridHanzioRefreshControlViewSpec.Companion {
    override fun constructor(): HybridHanzioRefreshControlView {
      val view = View(AndroidHost.context)
      return HybridHanzioRefreshControlView(view, ViewState(view))
    }
  }
}

class HybridHanzioSwitchView private constructor(
  container: FrameLayout,
  private val control: Switch,
  override val nativeState: ViewState,
) : HybridHanzioSwitchViewSpec(), NativeView, ViewOperations by nativeState {
  private var onValueChange: Callback<(value: Boolean) -> Unit>? = null

  override var value: Boolean = false
    set(value) {
      field = value
      if (control.isChecked != value) {
        control.isChecked = value
        if (!control.isLaidOut) control.jumpDrawablesToCurrentState()
      }
    }

  override var disabled: Boolean = false
    set(value) {
      field = value
      control.isEnabled = !value
      control.alpha = if (value) 0.5f else 1f
    }

  override var tintColor: String = ""
    set(value) {
      field = value
      val on = parseColorOrNull(value)
      val states = arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf())
      control.thumbTintList = on?.let { ColorStateList(states, intArrayOf(it, Color.WHITE)) }
      control.trackTintList = on?.let { ColorStateList(states, intArrayOf(it, Color.GRAY)) }
    }

  override var accessibilityTitle: String = ""
    set(value) {
      field = value
      control.contentDescription = value.ifEmpty { null }
    }

  init {
    nativeState.bind(this)
    container.addView(
      control,
      FrameLayout.LayoutParams(WRAP, WRAP, Gravity.CENTER_VERTICAL or Gravity.END),
    )
    control.setOnCheckedChangeListener { _, checked ->
      // Also runs when `value` is set from JS, which already knows.
      if (checked == value) return@setOnCheckedChangeListener
      value = checked
      onValueChange?.callOnUI(checked)
    }
  }

  override fun setOnValueChange(listener: Callback<(value: Boolean) -> Unit>?) {
    onValueChange = listener
  }

  companion object : HybridHanzioSwitchViewSpec.Companion {
    override fun constructor(): HybridHanzioSwitchView {
      val context = AndroidHost.context
      val container = FrameLayout(context)
      return HybridHanzioSwitchView(container, Switch(context), ViewState(container))
    }
  }
}

class HybridHanzioDatePickerView private constructor(
  private val container: FrameLayout,
  override val nativeState: ViewState,
) : HybridHanzioDatePickerViewSpec(), NativeView, ViewOperations by nativeState {
  private var onValueChange: Callback<(value: Double) -> Unit>? = null
  private var shownDisplay = ""
  private var button: Button? = null
  private var inline: CalendarView? = null

  override var value: Double = 0.0
  override var minimumValue: Double? = null
  override var maximumValue: Double? = null
  override var display: String = "compact"
  override var tintColor: String = ""
  override var accessibilityTitle: String = ""

  init {
    nativeState.bind(this)
  }

  override fun setOnValueChange(listener: Callback<(value: Double) -> Unit>?) {
    onValueChange = listener
  }

  override fun afterUpdate() {
    nativeState.afterUpdate()
    if (shownDisplay != display) {
      shownDisplay = display
      container.removeAllViews()
      button = null
      inline = null
      if (display == "inline") addInline() else addButton()
    }
    show()
  }

  private fun calendar() = Calendar.getInstance().apply { timeInMillis = value.toLong() }

  private fun addButton() {
    val text = Button(container.context, null, android.R.attr.borderlessButtonStyle).apply {
      isAllCaps = false
      isSingleLine = true
      textSize = 15f
      setPadding(0, 0, 0, 0)
      setOnClickListener { openDialog() }
    }
    button = text
    container.addView(text, FrameLayout.LayoutParams(MATCH, MATCH))
  }

  private fun addInline() {
    // DatePicker includes a second, tall year-and-day header. Use the native
    // calendar alone so six-week months fit without a nested vertical scroll.
    val picker = CalendarView(container.context)
    picker.setOnDateChangeListener { _, year, month, dayOfMonth ->
      pick(year, month, dayOfMonth)
    }
    inline = picker
    container.addView(picker, FrameLayout.LayoutParams(MATCH, MATCH))
  }

  private fun show() {
    button?.let {
      it.text = DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(value.toLong()))
      val color = parseColorOrNull(tintColor) ?: themeColor(it, android.R.attr.textColorPrimary, Color.BLACK)
      it.setTextColor(color)
      val surface = GradientDrawable().apply {
        setColor((color and 0x00FFFFFF) or 0x10000000)
        cornerRadius = 12f * container.resources.displayMetrics.density
      }
      it.background = RippleDrawable(ColorStateList.valueOf((color and 0x00FFFFFF) or 0x25000000), surface, null)
      it.contentDescription = if (accessibilityTitle.isEmpty()) null else "$accessibilityTitle, ${it.text}"
    }
    inline?.let { picker ->
      minimumValue?.let { picker.minDate = it.toLong() }
      maximumValue?.let { picker.maxDate = it.toLong() }
      picker.setDate(value.toLong(), false, false)
    }
  }

  private fun openDialog() {
    val day = calendar()
    val dialog = DatePickerDialog(
      AndroidHost.activity,
      { _, year, month, dayOfMonth -> pick(year, month, dayOfMonth) },
      day.get(Calendar.YEAR),
      day.get(Calendar.MONTH),
      day.get(Calendar.DAY_OF_MONTH),
    )
    minimumValue?.let { dialog.datePicker.minDate = it.toLong() }
    maximumValue?.let { dialog.datePicker.maxDate = it.toLong() }
    dialog.show()
  }

  private fun pick(year: Int, month: Int, dayOfMonth: Int) {
    val next = calendar().apply { set(year, month, dayOfMonth) }.timeInMillis.toDouble()
    if (next == value) return
    value = next
    show()
    onValueChange?.callOnUI(next)
  }

  companion object : HybridHanzioDatePickerViewSpec.Companion {
    override fun constructor(): HybridHanzioDatePickerView {
      val view = FrameLayout(AndroidHost.context)
      return HybridHanzioDatePickerView(view, ViewState(view))
    }
  }
}

// NitroUI keeps its views when the system's text size changes. Reapply the size
// in sp to the existing editor so it keeps the text, focus and selection.
private class HanzioEditor : EditText(AndroidHost.context) {
  var sizeSp = 17f
    set(value) {
      field = value
      textSize = value
    }

  init {
    textSize = sizeSp
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    textSize = sizeSp
  }
}

class HybridHanzioTextFieldView private constructor(
  private val field: HanzioEditor,
  override val nativeState: ViewState,
) : HybridHanzioTextFieldViewSpec(), NativeView, ViewOperations by nativeState {
  private var onChangeText: Callback<(text: String) -> Unit>? = null
  private var onSubmit: Callback<() -> Unit>? = null
  private var onFocus: Callback<() -> Unit>? = null
  private var onBlur: Callback<() -> Unit>? = null
  private var needsInputType = true

  override var value: String = ""
    set(value) {
      field = value
      if (this.field.text.toString() == value) return
      this.field.setText(value)
      this.field.setSelection(value.length)
    }

  override var placeholder: String = ""
    set(value) {
      field = value
      this.field.hint = value
    }

  override var placeholderColor: String = ""
    set(value) {
      field = value
      parseColorOrNull(value)?.let { this.field.setHintTextColor(it) }
    }

  override var secure: Boolean = false
    set(value) {
      field = value
      needsInputType = true
    }

  override var keyboardType: String = ""
    set(value) {
      field = value
      needsInputType = true
    }

  override var autoCapitalize: String = ""
    set(value) {
      field = value
      needsInputType = true
    }

  override var autoCorrect: Boolean = true
    set(value) {
      field = value
      needsInputType = true
    }

  override var contentType: String = ""
    set(value) {
      field = value
      val hint = when (value) {
        "username" -> View.AUTOFILL_HINT_USERNAME
        "email" -> View.AUTOFILL_HINT_EMAIL_ADDRESS
        "password" -> View.AUTOFILL_HINT_PASSWORD
        "newPassword" -> "newPassword"
        "oneTimeCode" -> "smsOTPCode"
        "name" -> View.AUTOFILL_HINT_NAME
        "phone" -> View.AUTOFILL_HINT_PHONE
        else -> null
      }
      if (hint == null) this.field.setAutofillHints(null) else this.field.setAutofillHints(hint)
    }

  override var returnKey: String = ""
    set(value) {
      field = value
      this.field.imeOptions = when (value) {
        "next" -> EditorInfo.IME_ACTION_NEXT
        "go" -> EditorInfo.IME_ACTION_GO
        "send" -> EditorInfo.IME_ACTION_SEND
        "search" -> EditorInfo.IME_ACTION_SEARCH
        else -> EditorInfo.IME_ACTION_DONE
      }
    }

  override var disabled: Boolean = false
    set(value) {
      field = value
      this.field.isEnabled = !value
    }

  override var fontSize: Double = 17.0
    set(value) {
      field = value
      this.field.sizeSp = if (value > 0) value.toFloat() else 17f
    }

  override var textColor: String = ""
    set(value) {
      field = value
      parseColorOrNull(value)?.let { color ->
        this.field.setTextColor(color)
        // Update placeholder tint alongside text color unless an explicit placeholderColor is set.
        if (placeholderColor.isEmpty()) {
          this.field.setHintTextColor((color and 0x00FFFFFF) or (0x73 shl 24))
        }
      }
    }

  override var maxLength: Double = 0.0
    set(value) {
      field = value
      val limit = value.toInt()
      this.field.filters = if (limit > 0) arrayOf(InputFilter.LengthFilter(limit)) else emptyArray()
    }

  override var clearButtonMode: String = ""

  override var accessibilityTitle: String = ""
    set(value) {
      field = value
      this.field.contentDescription = value.ifEmpty { null }
    }

  init {
    nativeState.bind(this)
    field.isSingleLine = true
    field.addTextChangedListener(object : TextWatcher {
      override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
      override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
      override fun afterTextChanged(s: Editable?) {
        val text = s?.toString() ?: ""
        // Also runs when `value` is set from JS, which already knows.
        if (text == value) return
        value = text
        onChangeText?.callOnUI(text)
      }
    })
    field.setOnFocusChangeListener { _, hasFocus ->
      if (hasFocus) onFocus?.callOnUI() else onBlur?.callOnUI()
    }
    field.setOnEditorActionListener { _, _, event ->
      // A hardware return key reports both its press and its release.
      if (event != null && event.action != android.view.KeyEvent.ACTION_DOWN) return@setOnEditorActionListener true
      val listener = onSubmit
      if (listener != null) listener.callOnUI() else hideKeyboard()
      true
    }
  }

  private fun hideKeyboard() {
    field.clearFocus()
    val keyboard = field.context.getSystemService(InputMethodManager::class.java)
    keyboard.hideSoftInputFromWindow(field.windowToken, 0)
  }

  override fun afterUpdate() {
    nativeState.afterUpdate()
    if (!needsInputType) return
    needsInputType = false
    val cursor = field.selectionEnd
    field.inputType = inputType()
    // Android forgets the font and the cursor when the input type changes.
    field.typeface = android.graphics.Typeface.DEFAULT
    if (cursor >= 0) field.setSelection(cursor.coerceAtMost(field.text.length))
  }

  private fun inputType(): Int {
    when (keyboardType) {
      "number" -> return InputType.TYPE_CLASS_NUMBER or
        if (secure) InputType.TYPE_NUMBER_VARIATION_PASSWORD else 0
      "decimal" -> return InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
      "phone" -> return InputType.TYPE_CLASS_PHONE
    }
    var type = InputType.TYPE_CLASS_TEXT
    type = type or when {
      secure -> InputType.TYPE_TEXT_VARIATION_PASSWORD
      keyboardType == "email" -> InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
      keyboardType == "url" -> InputType.TYPE_TEXT_VARIATION_URI
      else -> InputType.TYPE_TEXT_VARIATION_NORMAL
    }
    type = type or when (autoCapitalize) {
      "none" -> 0
      "words" -> InputType.TYPE_TEXT_FLAG_CAP_WORDS
      "characters" -> InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
      else -> InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
    }
    return if (autoCorrect) type else type or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
  }

  override fun setOnChangeText(listener: Callback<(text: String) -> Unit>?) {
    onChangeText = listener
  }

  override fun setOnSubmit(listener: Callback<() -> Unit>?) {
    onSubmit = listener
  }

  override fun setOnFocus(listener: Callback<() -> Unit>?) {
    onFocus = listener
  }

  override fun setOnBlur(listener: Callback<() -> Unit>?) {
    onBlur = listener
  }

  override fun focus() {
    if (!field.requestFocus()) return
    val keyboard = field.context.getSystemService(InputMethodManager::class.java)
    keyboard.showSoftInput(field, InputMethodManager.SHOW_IMPLICIT)
  }

  override fun blur() {
    hideKeyboard()
  }

  companion object : HybridHanzioTextFieldViewSpec.Companion {
    override fun constructor(): HybridHanzioTextFieldView {
      val view = HanzioEditor()
      return HybridHanzioTextFieldView(view, ViewState(view))
    }
  }
}

class HybridHanzioTextAreaView private constructor(
  private val field: HanzioEditor,
  override val nativeState: ViewState,
) : HybridHanzioTextAreaViewSpec(), NativeView, ViewOperations by nativeState {
  private var onChangeText: Callback<(text: String) -> Unit>? = null
  private var onFocus: Callback<() -> Unit>? = null
  private var onBlur: Callback<() -> Unit>? = null
  private var onContentHeightChange: Callback<(height: Double) -> Unit>? = null
  private var needsInputType = true
  private var lastReportedHeight = -1.0

  override var value: String = ""
    set(value) {
      field = value
      if (this.field.text.toString() == value) return
      this.field.setText(value)
      this.field.setSelection(value.length)
      reportContentHeight()
    }

  override var placeholder: String = ""
    set(value) {
      field = value
      this.field.hint = value
    }

  override var placeholderColor: String = ""
    set(value) {
      field = value
      parseColorOrNull(value)?.let { this.field.setHintTextColor(it) }
    }

  override var autoCapitalize: String = ""
    set(value) {
      field = value
      needsInputType = true
    }

  override var autoCorrect: Boolean = true
    set(value) {
      field = value
      needsInputType = true
    }

  override var disabled: Boolean = false
    set(value) {
      field = value
      this.field.isEnabled = !value
      this.field.alpha = if (value) 0.5f else 1f
    }

  override var fontSize: Double = 17.0
    set(value) {
      field = value
      this.field.sizeSp = if (value > 0) value.toFloat() else 17f
      reportContentHeight()
    }

  override var textColor: String = ""
    set(value) {
      field = value
      parseColorOrNull(value)?.let { color ->
        this.field.setTextColor(color)
        if (placeholderColor.isEmpty()) {
          this.field.setHintTextColor((color and 0x00FFFFFF) or (0x73 shl 24))
        }
      }
    }

  override var maxLength: Double = 0.0
    set(value) {
      field = value
      val limit = value.toInt()
      this.field.filters = if (limit > 0) arrayOf(InputFilter.LengthFilter(limit)) else emptyArray()
    }

  override var minLines: Double = 3.0
    set(value) {
      field = value
      this.field.minLines = value.toInt().coerceAtLeast(1)
      reportContentHeight()
    }

  override var maxLines: Double = 0.0
    set(value) {
      field = value
      val max = value.toInt()
      this.field.maxLines = if (max > 0) max else Int.MAX_VALUE
      reportContentHeight()
    }

  override var accessibilityTitle: String = ""
    set(value) {
      field = value
      this.field.contentDescription = value.ifEmpty { null }
    }

  init {
    nativeState.bind(this)
    field.isSingleLine = false
    field.gravity = Gravity.TOP or Gravity.START
    field.minLines = 3
    field.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> reportContentHeight() }
    field.addTextChangedListener(object : TextWatcher {
      override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
      override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
      override fun afterTextChanged(s: Editable?) {
        val text = s?.toString() ?: ""
        if (text == value) return
        value = text
        onChangeText?.callOnUI(text)
        reportContentHeight()
      }
    })
    field.setOnFocusChangeListener { _, hasFocus ->
      if (hasFocus) onFocus?.callOnUI() else onBlur?.callOnUI()
    }
  }

  private fun reportContentHeight() {
    field.post {
      val density = field.resources.displayMetrics.density
      if (density <= 0f) return@post
      val lines = field.lineCount.coerceAtLeast(minLines.toInt().coerceAtLeast(1))
      val cappedLines = if (maxLines > 0) min(lines, maxLines.toInt()) else lines
      val heightPx = cappedLines * field.lineHeight + field.compoundPaddingTop + field.compoundPaddingBottom
      val heightDp = (heightPx / density).toDouble()
      if (abs(heightDp - lastReportedHeight) >= 0.5) {
        lastReportedHeight = heightDp
        onContentHeightChange?.callOnUI(heightDp)
      }
    }
  }

  override fun afterUpdate() {
    nativeState.afterUpdate()
    if (!needsInputType) return
    needsInputType = false
    var type = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
    type = type or when (autoCapitalize) {
      "none" -> 0
      "words" -> InputType.TYPE_TEXT_FLAG_CAP_WORDS
      "characters" -> InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
      else -> InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
    }
    if (!autoCorrect) type = type or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
    val cursor = field.selectionEnd
    field.inputType = type
    field.typeface = android.graphics.Typeface.DEFAULT
    if (cursor >= 0) field.setSelection(cursor.coerceAtMost(field.text.length))
  }

  override fun setOnChangeText(listener: Callback<(text: String) -> Unit>?) {
    onChangeText = listener
  }

  override fun setOnFocus(listener: Callback<() -> Unit>?) {
    onFocus = listener
  }

  override fun setOnBlur(listener: Callback<() -> Unit>?) {
    onBlur = listener
  }

  override fun setOnContentHeightChange(listener: Callback<(height: Double) -> Unit>?) {
    onContentHeightChange = listener
  }

  override fun focus() {
    if (!field.requestFocus()) return
    val keyboard = field.context.getSystemService(InputMethodManager::class.java)
    keyboard.showSoftInput(field, InputMethodManager.SHOW_IMPLICIT)
  }

  override fun blur() {
    field.clearFocus()
    val keyboard = field.context.getSystemService(InputMethodManager::class.java)
    keyboard.hideSoftInputFromWindow(field.windowToken, 0)
  }

  companion object : HybridHanzioTextAreaViewSpec.Companion {
    override fun constructor(): HybridHanzioTextAreaView {
      val view = HanzioEditor()
      return HybridHanzioTextAreaView(view, ViewState(view))
    }
  }
}

class HybridHanzioSliderView private constructor(
  container: FrameLayout,
  private val slider: SeekBar,
  override val nativeState: ViewState,
) : HybridHanzioSliderViewSpec(), NativeView, ViewOperations by nativeState {
  private var onValueChange: Callback<(value: Double) -> Unit>? = null
  private var onSlidingComplete: Callback<(value: Double) -> Unit>? = null
  private var updatingFromJs = false
  private val resolution = 1000

  override var value: Double = 0.0
    set(v) {
      field = v
      syncSeekBar()
    }

  override var minimumValue: Double = 0.0
    set(v) {
      field = v
      syncSeekBar()
    }

  override var maximumValue: Double = 1.0
    set(v) {
      field = v
      syncSeekBar()
    }

  override var step: Double = 0.0
    set(v) {
      field = v
      syncSeekBar()
    }

  override var disabled: Boolean = false
    set(v) {
      field = v
      slider.isEnabled = !v
      slider.alpha = if (v) 0.5f else 1f
    }

  override var minimumTrackTintColor: String = ""
    set(v) {
      field = v
      slider.progressTintList = parseColorOrNull(v)?.let { ColorStateList.valueOf(it) }
    }

  override var maximumTrackTintColor: String = ""
    set(v) {
      field = v
      slider.progressBackgroundTintList = parseColorOrNull(v)?.let { ColorStateList.valueOf(it) }
    }

  override var thumbTintColor: String = ""
    set(v) {
      field = v
      slider.thumbTintList = parseColorOrNull(v)?.let { ColorStateList.valueOf(it) }
    }

  override var accessibilityTitle: String = ""
    set(v) {
      field = v
      slider.contentDescription = v.ifEmpty { null }
    }

  init {
    nativeState.bind(this)
    slider.max = resolution
    container.addView(slider, FrameLayout.LayoutParams(MATCH, WRAP, Gravity.CENTER_VERTICAL))
    slider.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
      override fun onProgressChanged(seekBar: SeekBar?, progress: Int, fromUser: Boolean) {
        if (!fromUser || updatingFromJs) return
        val next = snappedValue(progressToValue(progress))
        if (abs(next - value) > 0.0001) {
          value = next
          onValueChange?.callOnUI(next)
        }
      }

      override fun onStartTrackingTouch(seekBar: SeekBar?) {}

      override fun onStopTrackingTouch(seekBar: SeekBar?) {
        val next = snappedValue(progressToValue(slider.progress))
        value = next
        onSlidingComplete?.callOnUI(next)
      }
    })
  }

  private fun span(): Double = max(0.0001, maximumValue - minimumValue)

  private fun clampedValue(raw: Double): Double {
    val low = min(minimumValue, maximumValue)
    val high = max(minimumValue, maximumValue)
    return min(high, max(low, raw))
  }

  private fun snappedValue(raw: Double): Double {
    val clamped = clampedValue(raw)
    if (step <= 0.0 || !step.isFinite()) return clamped
    val steps = ((clamped - minimumValue) / step).roundToInt()
    return clampedValue(minimumValue + steps * step)
  }

  private fun progressToValue(progress: Int): Double =
    minimumValue + (progress.toDouble() / slider.max.coerceAtLeast(1)) * span()

  private fun syncSeekBar() {
    updatingFromJs = true
    val maxSteps = if (step > 0.0 && step.isFinite()) {
      (span() / step).roundToInt().coerceIn(1, 10_000)
    } else {
      resolution
    }
    if (slider.max != maxSteps) slider.max = maxSteps
    val fraction = ((clampedValue(value) - minimumValue) / span()).coerceIn(0.0, 1.0)
    val target = (fraction * maxSteps).roundToInt()
    if (slider.progress != target) slider.progress = target
    updatingFromJs = false
  }

  override fun setOnValueChange(listener: Callback<(value: Double) -> Unit>?) {
    onValueChange = listener
  }

  override fun setOnSlidingComplete(listener: Callback<(value: Double) -> Unit>?) {
    onSlidingComplete = listener
  }

  companion object : HybridHanzioSliderViewSpec.Companion {
    override fun constructor(): HybridHanzioSliderView {
      val ctx = AndroidHost.context
      val container = FrameLayout(ctx)
      return HybridHanzioSliderView(container, SeekBar(ctx), ViewState(container))
    }
  }
}
