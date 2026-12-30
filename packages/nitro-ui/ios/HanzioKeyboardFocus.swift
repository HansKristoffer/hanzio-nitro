internal import Foundation
internal import UIKit

/// Insets provide room to scroll. Reveal the focused editor inside that room
/// when the keyboard, text size or focused field changes.
final class HanzioKeyboardFocus: NSObject {
  private weak var editor: UIView?
  private weak var scroll: UIScrollView?
  private var contentSizeObservation: NSKeyValueObservation?

  func begin(_ editor: UIView) {
    var parent = editor.superview
    while let view = parent, !(view is UIScrollView) { parent = view.superview }
    guard let scroll = parent as? UIScrollView else { return }
    self.editor = editor
    self.scroll = scroll
    // Dynamic Type and multiline editing move fields after the keyboard has settled.
    contentSizeObservation = scroll.observe(\.contentSize, options: [.old, .new]) { [weak self] _, change in
      if change.oldValue != change.newValue { self?.reveal() }
    }
    for event in [UIResponder.keyboardDidShowNotification, UIResponder.keyboardDidChangeFrameNotification] {
      NotificationCenter.default.addObserver(self, selector: #selector(reveal(_:)), name: event, object: nil)
    }
    reveal()
  }

  func end() {
    NotificationCenter.default.removeObserver(self)
    contentSizeObservation = nil
    scroll = nil
    editor = nil
  }

  @objc private func reveal(_ notification: Notification? = nil) {
    let screenFrame = notification?.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect
    // Let the host's keyboard inset update the scrollable content size first.
    DispatchQueue.main.async { [weak self] in
      guard let editor = self?.editor, editor.isFirstResponder, let window = editor.window else { return }
      guard let scroll = self?.scroll, scroll.isScrollEnabled, !scroll.isDragging, !scroll.isDecelerating else { return }
      // Changing focus or Dynamic Type need not generate another keyboard event.
      // The window's own guide can be empty, so use its content controller.
      let root = window.rootViewController?.viewIfLoaded ?? window
      let keyboard = screenFrame.map { window.convert($0, from: nil as UIWindow?) }
        ?? root.convert(root.keyboardLayoutGuide.layoutFrame, to: window)
      guard keyboard.minY < window.bounds.maxY - window.safeAreaInsets.bottom,
            keyboard.maxY >= window.bounds.maxY - 1 else { return }
      let viewport = scroll.convert(scroll.bounds, to: window)
      let bottom = min(viewport.maxY, keyboard.minY)
      // Hints often wrap at accessibility sizes. Keep the editor itself in view first.
      let lines: CGFloat = editor.traitCollection.preferredContentSizeCategory.isAccessibilityCategory ? 2 : 1
      let clearance = lines * UIFont.preferredFont(forTextStyle: .footnote).lineHeight + 20
      let frame = editor.convert(editor.bounds, to: window)
      let top = viewport.minY + scroll.adjustedContentInset.top
      let delta = min(frame.minY - top, max(0, frame.maxY + clearance - bottom))
      let maxOffset = scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.height
      let target = max(-scroll.adjustedContentInset.top, min(scroll.contentOffset.y + delta, maxOffset))
      if abs(target - scroll.contentOffset.y) > 1 {
        scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: target), animated: !hanzioIsReduceMotionEnabled())
      }
    }
  }
}
