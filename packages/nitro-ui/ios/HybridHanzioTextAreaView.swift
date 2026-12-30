internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

final class HybridHanzioTextAreaView: HybridHanzioTextAreaViewSpec {
  typealias AllowedChildrenType = Never

  let view = HanzioTextAreaHostView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var value = "" {
    didSet { view.setTextValue(value) }
  }

  var placeholder = "" {
    didSet { view.placeholderText = placeholder }
  }

  var placeholderColor = "" {
    didSet { view.placeholderColorCss = placeholderColor }
  }

  var autoCapitalize = "" {
    didSet {
      switch autoCapitalize {
      case "none": view.textView.autocapitalizationType = .none
      case "words": view.textView.autocapitalizationType = .words
      case "characters": view.textView.autocapitalizationType = .allCharacters
      default: view.textView.autocapitalizationType = .sentences
      }
    }
  }

  var autoCorrect = true {
    didSet {
      view.textView.autocorrectionType = autoCorrect ? .default : .no
      view.textView.spellCheckingType = autoCorrect ? .default : .no
    }
  }

  var disabled = false {
    didSet {
      view.textView.isEditable = !disabled
      view.textView.isSelectable = !disabled
      view.alpha = disabled ? 0.5 : 1.0
    }
  }

  var fontSize = 17.0 {
    didSet { view.applyFontSize(fontSize > 0 ? fontSize : 17.0) }
  }

  var textColor = "" {
    didSet { view.textView.textColor = hanzioCssColor(textColor) ?? .label }
  }

  var maxLength = 0.0 {
    didSet { view.maxLength = max(0, Int(maxLength.rounded())) }
  }

  var minLines = 3.0 {
    didSet {
      view.minLines = max(1, Int(minLines.rounded()))
      view.reportContentHeightIfNeeded()
    }
  }

  var maxLines = 0.0 {
    didSet {
      view.maxLines = max(0, Int(maxLines.rounded()))
      view.reportContentHeightIfNeeded()
    }
  }

  var accessibilityTitle = "" {
    didSet { view.textView.accessibilityLabel = accessibilityTitle.isEmpty ? nil : accessibilityTitle }
  }

  func setOnChangeText(listener: (any Callback<(String), Void>)?) throws {
    view.onChangeText = listener
  }

  func setOnFocus(listener: (any Callback<(), Void>)?) throws {
    view.onFocus = listener
  }

  func setOnBlur(listener: (any Callback<(), Void>)?) throws {
    view.onBlur = listener
  }

  func setOnContentHeightChange(listener: (any Callback<(Double), Void>)?) throws {
    view.onContentHeightChange = listener
  }

  func focus() throws {
    view.textView.becomeFirstResponder()
  }

  func blur() throws {
    view.textView.resignFirstResponder()
  }
}

final class HanzioTextAreaHostView: UIView, UITextViewDelegate {
  private let keyboardFocus = HanzioKeyboardFocus()
  let textView = UITextView()
  private let placeholderLabel = UILabel()
  private var lastReportedHeight: CGFloat = -1

  var maxLength: Int = 0
  var minLines: Int = 3
  var maxLines: Int = 0
  var onChangeText: (any Callback<(String), Void>)?
  var onFocus: (any Callback<(), Void>)?
  var onBlur: (any Callback<(), Void>)?
  var onContentHeightChange: (any Callback<(Double), Void>)?

  var placeholderText = "" {
    didSet {
      placeholderLabel.text = placeholderText
      updatePlaceholderVisibility()
    }
  }

  var placeholderColorCss = "" {
    didSet {
      placeholderLabel.textColor = hanzioCssColor(placeholderColorCss) ?? .placeholderText
    }
  }

  override init(frame: CGRect) {
    super.init(frame: frame)
    textView.backgroundColor = .clear
    textView.font = .preferredFont(forTextStyle: .body)
    textView.adjustsFontForContentSizeCategory = true
    textView.textColor = .label
    textView.textContainerInset = UIEdgeInsets(top: 8, left: 4, bottom: 8, right: 4)
    textView.delegate = self
    addSubview(textView)

    placeholderLabel.font = textView.font
    placeholderLabel.adjustsFontForContentSizeCategory = true
    placeholderLabel.textColor = .placeholderText
    placeholderLabel.numberOfLines = 0
    placeholderLabel.isUserInteractionEnabled = false
    addSubview(placeholderLabel)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    textView.frame = bounds
    let inset = textView.textContainerInset
    let padding = textView.textContainer.lineFragmentPadding
    let maxW = max(0, bounds.width - inset.left - inset.right - padding * 2)
    let size = placeholderLabel.sizeThatFits(CGSize(width: maxW, height: .greatestFiniteMagnitude))
    placeholderLabel.frame = CGRect(
      x: inset.left + padding,
      y: inset.top,
      width: maxW,
      height: size.height
    )
    reportContentHeightIfNeeded()
  }

  func applyFontSize(_ size: Double) {
    let font = UIFontMetrics(forTextStyle: .body).scaledFont(for: .systemFont(ofSize: CGFloat(size)))
    textView.font = font
    placeholderLabel.font = font
    setNeedsLayout()
  }

  func setTextValue(_ next: String) {
    // Replacing the text while composing would cancel an active IME session.
    guard textView.text != next, textView.markedTextRange == nil else { return }
    textView.text = next
    updatePlaceholderVisibility()
    reportContentHeightIfNeeded()
  }

  private func updatePlaceholderVisibility() {
    placeholderLabel.isHidden = !textView.text.isEmpty || placeholderText.isEmpty
  }

  func reportContentHeightIfNeeded() {
    guard bounds.width > 0 else { return }
    let font = textView.font ?? .systemFont(ofSize: 17)
    let lineHeight = font.lineHeight
    let inset = textView.textContainerInset
    let verticalPadding = inset.top + inset.bottom
    let minHeight = ceil(CGFloat(minLines) * lineHeight + verticalPadding)
    let fitting = textView.sizeThatFits(CGSize(width: bounds.width, height: .greatestFiniteMagnitude)).height
    var clamped = max(minHeight, ceil(fitting))
    if maxLines > 0 {
      let maxHeight = ceil(CGFloat(maxLines) * lineHeight + verticalPadding)
      clamped = min(clamped, maxHeight)
    }
    if abs(clamped - lastReportedHeight) >= 0.5 {
      lastReportedHeight = clamped
      onContentHeightChange?.callAndForget(Double(clamped))
    }
  }

  func textViewDidBeginEditing(_ textView: UITextView) {
    keyboardFocus.begin(textView)
    onFocus?.callAndForget(())
  }

  func textViewDidEndEditing(_ textView: UITextView) {
    keyboardFocus.end()
    onBlur?.callAndForget(())
  }

  func textViewDidChange(_ textView: UITextView) {
    updatePlaceholderVisibility()
    reportContentHeightIfNeeded()
    onChangeText?.callAndForget(textView.text ?? "")
  }

  func textView(
    _ textView: UITextView,
    shouldChangeTextIn range: NSRange,
    replacementText text: String
  ) -> Bool {
    guard maxLength > 0 else { return true }
    if textView.markedTextRange != nil { return true }
    let current = (textView.text ?? "") as NSString
    return current.length - range.length + (text as NSString).length <= maxLength
  }
}
