internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

/// Keeps a control at its own size, centered vertically at the trailing edge, or fills the view.
final class ControlHostView<Control: UIControl>: UIView {
  let control: Control
  var fills = false {
    didSet { setNeedsLayout() }
  }

  init(_ control: Control) {
    self.control = control
    super.init(frame: .zero)
    addSubview(control)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    if fills {
      control.frame = bounds
      return
    }
    let size = control.systemLayoutSizeFitting(UIView.layoutFittingCompressedSize)
    let isRightToLeft = effectiveUserInterfaceLayoutDirection == .rightToLeft
    control.frame = CGRect(
      x: isRightToLeft ? 0 : bounds.width - size.width,
      y: (bounds.height - size.height) / 2,
      width: size.width,
      height: size.height
    )
  }
}

// MARK: - Switch

final class HybridHanzioSwitchView: HybridHanzioSwitchViewSpec {
  typealias AllowedChildrenType = Never

  let view = ControlHostView(UISwitch())
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []
  private var onValueChange: (any Callback<(Bool), Void>)?

  override init() throws {
    try super.init()
    let action = UIAction { [weak self] action in
      guard let self, let control = action.sender as? UISwitch else { return }
      value = control.isOn
      onValueChange?.callAndForget(control.isOn)
    }
    view.control.addAction(action, for: .valueChanged)
  }

  var value = false {
    didSet {
      guard view.control.isOn != value else { return }
      view.control.setOn(value, animated: view.window != nil)
    }
  }

  var disabled = false {
    didSet { view.control.isEnabled = !disabled }
  }

  var tintColor = "" {
    didSet { view.control.onTintColor = hanzioCssColor(tintColor) }
  }

  var accessibilityTitle = "" {
    didSet { view.control.accessibilityLabel = accessibilityTitle.isEmpty ? nil : accessibilityTitle }
  }

  func setOnValueChange(listener: (any Callback<(Bool), Void>)?) throws {
    onValueChange = listener
  }
}

// MARK: - Date picker

final class HybridHanzioDatePickerView: HybridHanzioDatePickerViewSpec {
  typealias AllowedChildrenType = Never

  let view = ControlHostView(UIDatePicker())
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []
  private var onValueChange: (any Callback<(Double), Void>)?

  override init() throws {
    try super.init()
    view.control.datePickerMode = .date
    view.control.preferredDatePickerStyle = .compact
    let action = UIAction { [weak self] action in
      guard let self, let control = action.sender as? UIDatePicker else { return }
      let milliseconds = (control.date.timeIntervalSince1970 * 1000).rounded()
      value = milliseconds
      onValueChange?.callAndForget(milliseconds)
    }
    view.control.addAction(action, for: .valueChanged)
  }

  var value = 0.0 {
    didSet {
      let date = Self.date(value)
      if view.control.date != date { view.control.date = date }
    }
  }

  var minimumValue: Double? {
    didSet { view.control.minimumDate = minimumValue.map(Self.date) }
  }

  var maximumValue: Double? {
    didSet { view.control.maximumDate = maximumValue.map(Self.date) }
  }

  var display = "compact" {
    didSet {
      let isInline = display == "inline"
      view.control.preferredDatePickerStyle = isInline ? .inline : .compact
      view.fills = isInline
    }
  }

  var tintColor = "" {
    didSet { view.control.tintColor = hanzioCssColor(tintColor) }
  }

  var accessibilityTitle = "" {
    didSet { view.control.accessibilityLabel = accessibilityTitle.isEmpty ? nil : accessibilityTitle }
  }

  func setOnValueChange(listener: (any Callback<(Double), Void>)?) throws {
    onValueChange = listener
  }

  private static func date(_ milliseconds: Double) -> Date {
    Date(timeIntervalSince1970: milliseconds / 1000)
  }
}

// MARK: - Text field

final class HybridHanzioTextFieldView: HybridHanzioTextFieldViewSpec {
  typealias AllowedChildrenType = Never

  let view = HanzioTextField()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []
  private var onChangeText: (any Callback<(String), Void>)?

  override init() throws {
    try super.init()
    view.font = .preferredFont(forTextStyle: .body)
    view.adjustsFontForContentSizeCategory = true
    view.delegate = view
    let action = UIAction { [weak self] action in
      guard let self, let field = action.sender as? UITextField else { return }
      onChangeText?.callAndForget(field.text ?? "")
    }
    view.addAction(action, for: .editingChanged)
  }

  var value = "" {
    didSet {
      // Replacing the text would cancel what an input method is still composing.
      guard view.text != value, view.markedTextRange == nil else { return }
      view.text = value
    }
  }

  var placeholder = "" {
    didSet { applyPlaceholder() }
  }

  var placeholderColor = "" {
    didSet { applyPlaceholder() }
  }

  private func applyPlaceholder() {
    if let color = hanzioCssColor(placeholderColor), !placeholder.isEmpty {
      view.attributedPlaceholder = NSAttributedString(
        string: placeholder,
        attributes: [.foregroundColor: color]
      )
    } else {
      view.attributedPlaceholder = nil
      view.placeholder = placeholder
    }
  }

  var secure = false {
    didSet {
      guard secure != oldValue else { return }
      view.setSecure(secure)
    }
  }

  var keyboardType = "" {
    didSet {
      switch keyboardType {
      case "email": view.keyboardType = .emailAddress
      case "number": view.keyboardType = .numberPad
      case "decimal": view.keyboardType = .decimalPad
      case "phone": view.keyboardType = .phonePad
      case "url": view.keyboardType = .URL
      default: view.keyboardType = .default
      }
    }
  }

  var contentType = "" {
    didSet {
      switch contentType {
      case "username": view.textContentType = .username
      case "email": view.textContentType = .emailAddress
      case "password": view.textContentType = .password
      case "newPassword": view.textContentType = .newPassword
      case "oneTimeCode": view.textContentType = .oneTimeCode
      case "name": view.textContentType = .name
      case "organization": view.textContentType = .organizationName
      case "phone": view.textContentType = .telephoneNumber
      default: view.textContentType = nil
      }
    }
  }

  var autoCapitalize = "" {
    didSet {
      switch autoCapitalize {
      case "none": view.autocapitalizationType = .none
      case "words": view.autocapitalizationType = .words
      case "characters": view.autocapitalizationType = .allCharacters
      default: view.autocapitalizationType = .sentences
      }
    }
  }

  var autoCorrect = true {
    didSet {
      view.autocorrectionType = autoCorrect ? .default : .no
      view.spellCheckingType = autoCorrect ? .default : .no
    }
  }

  var returnKey = "" {
    didSet {
      switch returnKey {
      case "next": view.returnKeyType = .next
      case "go": view.returnKeyType = .go
      case "done": view.returnKeyType = .done
      case "send": view.returnKeyType = .send
      case "search": view.returnKeyType = .search
      default: view.returnKeyType = .default
      }
    }
  }

  var disabled = false {
    didSet { view.isEnabled = !disabled }
  }

  var fontSize = 17.0 {
    didSet {
      view.font = UIFontMetrics(forTextStyle: .body).scaledFont(
        for: .systemFont(ofSize: fontSize > 0 ? fontSize : 17)
      )
    }
  }

  var textColor = "" {
    didSet { view.textColor = hanzioCssColor(textColor) ?? .label }
  }

  var maxLength = 0.0 {
    didSet { view.maxLength = max(0, Int(maxLength.rounded())) }
  }

  var clearButtonMode = "" {
    didSet {
      switch clearButtonMode {
      case "whileEditing": view.clearButtonMode = .whileEditing
      case "unlessEditing": view.clearButtonMode = .unlessEditing
      case "always": view.clearButtonMode = .always
      default: view.clearButtonMode = .never
      }
    }
  }

  var accessibilityTitle = "" {
    didSet { view.accessibilityLabel = accessibilityTitle.isEmpty ? nil : accessibilityTitle }
  }

  func setOnChangeText(listener: (any Callback<(String), Void>)?) throws {
    onChangeText = listener
  }

  func setOnSubmit(listener: (any Callback<(), Void>)?) throws {
    view.onSubmit = listener
  }

  func setOnFocus(listener: (any Callback<(), Void>)?) throws {
    view.onFocus = listener
  }

  func setOnBlur(listener: (any Callback<(), Void>)?) throws {
    view.onBlur = listener
  }

  func focus() throws {
    view.becomeFirstResponder()
  }

  func blur() throws {
    view.resignFirstResponder()
  }
}

final class HanzioTextField: UITextField, UITextFieldDelegate {
  private let keyboardFocus = HanzioKeyboardFocus()
  var onSubmit: (any Callback<(), Void>)?
  var onFocus: (any Callback<(), Void>)?
  var onBlur: (any Callback<(), Void>)?
  var maxLength: Int = 0

  func setSecure(_ secure: Bool) {
    isSecureTextEntry = secure
    // UIKit clears a secure field on the first key after a toggle, unless the text is put back.
    guard isFirstResponder, let current = text, !current.isEmpty else { return }
    text = nil
    insertText(current)
  }

  func textFieldShouldReturn(_ textField: UITextField) -> Bool {
    // Whoever listens decides where the focus goes next.
    if let onSubmit { onSubmit.callAndForget(()) } else { resignFirstResponder() }
    return false
  }

  func textFieldDidBeginEditing(_ textField: UITextField) {
    keyboardFocus.begin(textField)
    onFocus?.callAndForget(())
  }

  func textFieldDidEndEditing(_ textField: UITextField) {
    keyboardFocus.end()
    onBlur?.callAndForget(())
  }

  func textField(
    _ textField: UITextField,
    shouldChangeCharactersIn range: NSRange,
    replacementString string: String
  ) -> Bool {
    guard maxLength > 0 else { return true }
    // Allow IME composition to finish before enforcing the character limit.
    if textField.markedTextRange != nil { return true }
    let current = (textField.text ?? "") as NSString
    let nextLength = current.length - range.length + (string as NSString).length
    return nextLength <= maxLength
  }
}
