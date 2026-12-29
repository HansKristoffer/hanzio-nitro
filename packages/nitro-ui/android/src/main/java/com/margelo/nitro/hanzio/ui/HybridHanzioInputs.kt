package com.margelo.nitro.hanzio.ui

import android.app.DatePickerDialog
import android.content.res.ColorStateList
import android.graphics.Color
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.DatePicker
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.Switch
import android.widget.TextView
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
  private var button: TextView? = null
  private var inline: DatePicker? = null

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
    val text = TextView(container.context).apply {
      gravity = Gravity.CENTER_VERTICAL or Gravity.END
      textSize = 16f
      setOnClickListener { openDialog() }
    }
    button = text
    container.addView(text, FrameLayout.LayoutParams(MATCH, MATCH))
  }

  private fun addInline() {
    val picker = DatePicker(container.context)
    val day = calendar()
    picker.init(day.get(Calendar.YEAR), day.get(Calendar.MONTH), day.get(Calendar.DAY_OF_MONTH)) {
      _, year, month, dayOfMonth -> pick(year, month, dayOfMonth)
    }
    inline = picker
    container.addView(picker, FrameLayout.LayoutParams(MATCH, MATCH))
  }

  private fun show() {
    button?.let {
      it.text = DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(value.toLong()))
      it.setTextColor(parseColorOrNull(tintColor) ?: Color.BLACK)
      it.contentDescription = if (accessibilityTitle.isEmpty()) null else "$accessibilityTitle, ${it.text}"
    }
    inline?.let {
      limit(it)
      val day = calendar()
      // Does nothing, and calls no listener, when this day is already picked.
      it.updateDate(day.get(Calendar.YEAR), day.get(Calendar.MONTH), day.get(Calendar.DAY_OF_MONTH))
    }
  }

  private fun limit(picker: DatePicker) {
    minimumValue?.let { picker.minDate = it.toLong() }
    maximumValue?.let { picker.maxDate = it.toLong() }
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
    limit(dialog.datePicker)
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

class HybridHanzioTextFieldView private constructor(
  private val field: EditText,
  override val nativeState: ViewState,
) : HybridHanzioTextFieldViewSpec(), NativeView, ViewOperations by nativeState {
  private var onChangeText: Callback<(text: String) -> Unit>? = null
  private var onSubmit: Callback<() -> Unit>? = null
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
      this.field.textSize = if (value > 0) value.toFloat() else 17f
    }

  override var textColor: String = ""
    set(value) {
      field = value
      parseColorOrNull(value)?.let { color ->
        this.field.setTextColor(color)
        // Update placeholder tint alongside text color so dark/light switches don't need a remount.
        this.field.setHintTextColor((color and 0x00FFFFFF) or (0x73 shl 24))
      }
    }

  override var accessibilityTitle: String = ""
    set(value) {
      field = value
      this.field.contentDescription = value.ifEmpty { null }
    }

  init {
    nativeState.bind(this)
    field.textSize = 17f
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

  override fun focus() {
    if (!field.requestFocus()) return
    val keyboard = field.context.getSystemService(InputMethodManager::class.java)
    keyboard.showSoftInput(field, InputMethodManager.SHOW_IMPLICIT)
  }

  companion object : HybridHanzioTextFieldViewSpec.Companion {
    override fun constructor(): HybridHanzioTextFieldView {
      val view = EditText(AndroidHost.context)
      return HybridHanzioTextFieldView(view, ViewState(view))
    }
  }
}
