internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

// MARK: - SF Symbol Icon View

private struct SymbolRasterKey: Hashable {
  let name: String
  let sizeHalfPt: Int
  let colorKey: String
  let scale: Int
  let dark: Bool
}

final class HybridHanzioSymbolIconView: HybridHanzioSymbolIconViewSpec {
  typealias AllowedChildrenType = Never

  private static let fallbackName = "questionmark.circle"
  private static var rasterCache: [SymbolRasterKey: CGImage] = [:]
  private static var colorCache: [String: UIColor] = [:]

  let view = UIView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var name: String = ""
  var size: Double = 20
  var color: String = ""
  private var appliedKey: SymbolRasterKey?

  override init() throws {
    try super.init()
    view.contentMode = .scaleAspectFit
    view.layer.contentsGravity = .resizeAspect
    view.tintAdjustmentMode = .normal
    view.isUserInteractionEnabled = false
  }

  func afterUpdate() throws {
    guard !name.isEmpty, size > 0 else {
      view.layer.contents = nil
      appliedKey = nil
      return
    }
    let displayScale = view.traitCollection.displayScale
    let scale: CGFloat = displayScale > 0 ? displayScale : 3.0
    let isDark = color.isEmpty && view.traitCollection.userInterfaceStyle == .dark
    let key = SymbolRasterKey(
      name: name,
      sizeHalfPt: Int((size * 2).rounded()),
      colorKey: color,
      scale: Int(scale.rounded()),
      dark: isDark
    )
    guard appliedKey != key else { return }
    appliedKey = key

    if let cached = Self.rasterCache[key] {
      view.layer.contentsScale = scale
      view.layer.contents = cached
      return
    }

    let tint: UIColor
    if let cachedColor = Self.colorCache[color] {
      tint = cachedColor
    } else if let parsed = hanzioCssColor(color) {
      if Self.colorCache.count > 128 { Self.colorCache.removeAll() }
      Self.colorCache[color] = parsed
      tint = parsed
    } else {
      tint = UIColor.label.resolvedColor(with: view.traitCollection)
    }

    guard let cgImage = Self.rasterize(name: name, size: size, tint: tint, scale: scale) else {
      view.layer.contents = nil
      return
    }
    if Self.rasterCache.count >= 512 { Self.rasterCache.removeAll(keepingCapacity: true) }
    Self.rasterCache[key] = cgImage
    view.layer.contentsScale = scale
    view.layer.contents = cgImage
  }

  nonisolated private static func rasterize(
    name: String,
    size: Double,
    tint: UIColor,
    scale: CGFloat
  ) -> CGImage? {
    let config = UIImage.SymbolConfiguration(pointSize: CGFloat(size), weight: .regular)
    guard let symbol =
      UIImage(systemName: name, withConfiguration: config)
      ?? UIImage(systemName: fallbackName, withConfiguration: config)
    else { return nil }
    let tinted = symbol.withTintColor(tint, renderingMode: .alwaysOriginal)
    let format = UIGraphicsImageRendererFormat()
    format.scale = scale
    format.opaque = false
    let targetSize = CGSize(width: max(tinted.size.width, 1), height: max(tinted.size.height, 1))
    return UIGraphicsImageRenderer(size: targetSize, format: format).image { _ in
      tinted.draw(in: CGRect(origin: .zero, size: targetSize))
    }.cgImage
  }

  @MainActor
  static func preload(_ symbols: [SymbolPreload]) {
    let screenScale = UIApplication.shared.connectedScenes
      .compactMap { ($0 as? UIWindowScene)?.screen.scale }.first
    guard let scale = screenScale, scale > 0 else { return }
    var pending: [SymbolRasterKey: Double] = [:]
    for symbol in symbols {
      guard !symbol.name.isEmpty, symbol.size > 0, !symbol.color.isEmpty else { continue }
      let key = SymbolRasterKey(
        name: symbol.name,
        sizeHalfPt: Int((symbol.size * 2).rounded()),
        colorKey: symbol.color,
        scale: Int(scale.rounded()),
        dark: false
      )
      if rasterCache[key] == nil { pending[key] = symbol.size }
    }
    guard !pending.isEmpty else { return }
    DispatchQueue.global(qos: .userInitiated).async {
      for (key, size) in pending {
        guard let tint = hanzioCssColor(key.colorKey),
              let image = rasterize(name: key.name, size: size, tint: tint, scale: scale)
        else { continue }
        DispatchQueue.main.async {
          if rasterCache.count < 512, rasterCache[key] == nil {
            rasterCache[key] = image
          }
        }
      }
    }
  }
}

// MARK: - Segmented Control View

final class HybridHanzioSegmentedControlView: HybridHanzioSegmentedControlViewSpec {
  typealias AllowedChildrenType = Never

  let view = SegmentedControlHostView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var labels: [String] = [] { didSet { if labels != oldValue { labelsDirty = true } } }
  var selectedIndex: Double = -1 { didSet { if selectedIndex != oldValue { selectionDirty = true } } }
  var apportionsSegmentWidthsByContent: Bool = false {
    didSet { if apportionsSegmentWidthsByContent != oldValue { sizingDirty = true } }
  }
  var fontSize: Double = 0 { didSet { if fontSize != oldValue { attributesDirty = true } } }
  var trackColor: String = "" { didSet { if trackColor != oldValue { colorsDirty = true } } }
  var selectedColor: String = "" { didSet { if selectedColor != oldValue { colorsDirty = true } } }
  var textColor: String = "" { didSet { if textColor != oldValue { attributesDirty = true } } }
  var mutedColor: String = "" { didSet { if mutedColor != oldValue { attributesDirty = true } } }
  var appearance: String = "light" { didSet { if appearance != oldValue { appearanceDirty = true } } }

  private var labelsDirty = false
  private var selectionDirty = false
  private var sizingDirty = false
  private var colorsDirty = true
  private var attributesDirty = true
  private var appearanceDirty = true

  func setOnSelectionChange(listener: (any Callback<(Double), Void>)?) throws {
    view.onSelectionChange = listener
  }

  func afterUpdate() throws {
    if appearanceDirty {
      appearanceDirty = false
      view.applyAppearance(appearance)
    }
    if colorsDirty {
      colorsDirty = false
      view.applySurfaceColors(track: trackColor, selected: selectedColor)
    }
    if attributesDirty {
      attributesDirty = false
      view.applyTextAttributes(text: textColor, muted: mutedColor, fontSize: fontSize)
    }
    if labelsDirty {
      labelsDirty = false
      sizingDirty = false
      selectionDirty = false
      view.applySegments(
        labels: labels,
        selectedIndex: Int(selectedIndex.rounded()),
        apportionsByContent: apportionsSegmentWidthsByContent
      )
      return
    }
    if sizingDirty {
      sizingDirty = false
      view.applyApportionsByContent(apportionsSegmentWidthsByContent)
    }
    if selectionDirty {
      selectionDirty = false
      view.applySelection(Int(selectedIndex.rounded()), count: labels.count)
    }
  }
}

final class SegmentedControlHostView: UIView {
  private let control = UISegmentedControl()
  var onSelectionChange: (any Callback<(Double), Void>)?

  override init(frame: CGRect) {
    super.init(frame: frame)
    addSubview(control)
    control.addTarget(self, action: #selector(selectionChanged), for: .valueChanged)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard control.frame != bounds else { return }
    UIView.performWithoutAnimation {
      control.frame = bounds
    }
  }

  func applyAppearance(_ appearance: String) {
    overrideUserInterfaceStyle = appearance == "dark" ? .dark : .light
  }

  func applySurfaceColors(track: String, selected: String) {
    control.backgroundColor = track.isEmpty ? nil : (hanzioCssColor(track) ?? .secondarySystemBackground)
    control.selectedSegmentTintColor =
      selected.isEmpty ? nil : (hanzioCssColor(selected) ?? .secondarySystemFill)
  }

  func applyTextAttributes(text: String, muted: String, fontSize: Double) {
    let selectedForeground = hanzioCssColor(text) ?? .label
    let normalForeground = hanzioCssColor(muted) ?? .secondaryLabel
    var normalAttrs: [NSAttributedString.Key: Any] = [.foregroundColor: normalForeground]
    var selectedAttrs: [NSAttributedString.Key: Any] = [.foregroundColor: selectedForeground]
    if fontSize > 0 {
      let base = CGFloat(fontSize)
      let metrics = UIFontMetrics(forTextStyle: .subheadline)
      let normalFont = metrics.scaledFont(
        for: UIFont.systemFont(ofSize: base, weight: .regular),
        maximumPointSize: base + 3
      )
      let selectedFont = metrics.scaledFont(
        for: UIFont.systemFont(ofSize: base, weight: .semibold),
        maximumPointSize: base + 3
      )
      normalAttrs[.font] = normalFont
      selectedAttrs[.font] = selectedFont
    }
    control.setTitleTextAttributes(normalAttrs, for: .normal)
    control.setTitleTextAttributes(selectedAttrs, for: .selected)
  }

  func applySegments(labels: [String], selectedIndex: Int, apportionsByContent: Bool) {
    UIView.performWithoutAnimation {
      control.removeAllSegments()
      for (idx, title) in labels.enumerated() {
        control.insertSegment(withTitle: title, at: idx, animated: false)
      }
      control.apportionsSegmentWidthsByContent = apportionsByContent
      control.selectedSegmentIndex = (0..<labels.count).contains(selectedIndex)
        ? selectedIndex : UISegmentedControl.noSegment
      control.layoutIfNeeded()
    }
  }

  func applyApportionsByContent(_ value: Bool) {
    guard control.apportionsSegmentWidthsByContent != value else { return }
    UIView.performWithoutAnimation {
      control.apportionsSegmentWidthsByContent = value
      control.layoutIfNeeded()
    }
  }

  func applySelection(_ selectedIndex: Int, count: Int) {
    let target = (0..<count).contains(selectedIndex) ? selectedIndex : UISegmentedControl.noSegment
    guard control.selectedSegmentIndex != target else { return }
    UIView.performWithoutAnimation {
      control.selectedSegmentIndex = target
      control.layoutIfNeeded()
    }
  }

  @objc private func selectionChanged() {
    onSelectionChange?.callAndForget(Double(control.selectedSegmentIndex))
  }
}

// MARK: - Activity Indicator View

final class HybridHanzioActivityIndicatorView: HybridHanzioActivityIndicatorViewSpec {
  typealias AllowedChildrenType = Never

  let view = ActivityIndicatorHostView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var color: String = "" {
    didSet {
      view.tintColorOverride = color.isEmpty ? nil : hanzioCssColor(color)
    }
  }
}

final class ActivityIndicatorHostView: UIView {
  private let spinner = UIActivityIndicatorView(style: .medium)

  var tintColorOverride: UIColor? {
    didSet { spinner.color = tintColorOverride ?? .secondaryLabel }
  }

  override init(frame: CGRect) {
    super.init(frame: frame)
    spinner.color = .secondaryLabel
    spinner.hidesWhenStopped = false
    spinner.translatesAutoresizingMaskIntoConstraints = false
    addSubview(spinner)
    NSLayoutConstraint.activate([
      spinner.centerXAnchor.constraint(equalTo: centerXAnchor),
      spinner.centerYAnchor.constraint(equalTo: centerYAnchor),
    ])
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let minSide = min(bounds.width, bounds.height)
    if minSide > 0 && minSide < 20 {
      let scale = max(0.5, minSide / 20.0)
      spinner.transform = CGAffineTransform(scaleX: scale, y: scale)
    } else if spinner.transform != .identity {
      spinner.transform = .identity
    }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil {
      spinner.stopAnimating()
    } else {
      spinner.startAnimating()
    }
  }
}
