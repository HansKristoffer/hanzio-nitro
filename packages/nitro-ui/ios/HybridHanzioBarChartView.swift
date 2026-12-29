internal import Charts
internal import Combine
internal import CoreGraphics
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import SwiftUI
internal import UIKit

final class HybridHanzioBarChartView: HybridHanzioBarChartViewSpec {
  typealias AllowedChildrenType = Never

  let view = HanzioBarChartHostView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var dataJson: String = ""
  var selectedIndex: Double = -1
  var gridColor: String = ""
  var ruleColor: String = ""

  private var appliedDataJson = ""
  private var appliedSelectedIndex: Double = -2
  private var appliedGridColor = ""
  private var appliedRuleColor = ""

  func afterUpdate() throws {
    if dataJson != appliedDataJson || gridColor != appliedGridColor || ruleColor != appliedRuleColor {
      appliedDataJson = dataJson
      appliedGridColor = gridColor
      appliedRuleColor = ruleColor
      view.update(dataJson: dataJson, gridColorHex: gridColor, ruleColorHex: ruleColor)
    }
    if selectedIndex != appliedSelectedIndex {
      appliedSelectedIndex = selectedIndex
      let idx = Int(selectedIndex.rounded())
      view.applyExternalSelection(idx >= 0 ? idx : nil)
    }
  }

  func setOnSelectIndex(listener: (any Callback<(Double), Void>)?) throws {
    view.onSelectIndex = listener
  }
}

private struct ChartSegmentDTO: Decodable {
  let value: Double
  let color: String
}

private struct ChartBucketDTO: Decodable {
  let segments: [ChartSegmentDTO]
}

private struct ChartPayloadDTO: Decodable {
  let maxValue: Double?
  let sections: Int?
  let buckets: [ChartBucketDTO]
}

private struct ChartBarMark: Identifiable {
  let id: String
  let bucketIndex: Int
  let value: Double
  let color: SwiftUI.Color
  let isTop: Bool
}

private final class HanzioBarChartModel: ObservableObject {
  @Published var bucketCount: Int = 0
  @Published var maxValue: Double = 1
  @Published var gridValues: [Double] = []
  @Published var marks: [ChartBarMark] = []
  @Published var selectedIndex: Int? = nil
  @Published var gridColor: SwiftUI.Color = .secondary.opacity(0.25)
  @Published var ruleColor: SwiftUI.Color = .secondary
}

final class HanzioBarChartHostView: UIView {
  private let model = HanzioBarChartModel()
  private var hostingController: UIHostingController<HanzioBarChartSwiftUIView>?
  private let haptic = UISelectionFeedbackGenerator()

  var onSelectIndex: (any Callback<(Double), Void>)?

  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = .clear
    let rootView = HanzioBarChartSwiftUIView(model: model) { [weak self] index, triggerHaptic in
      guard let self else { return }
      if triggerHaptic {
        self.haptic.selectionChanged()
      }
      self.onSelectIndex?.callAndForget(Double(index))
    }
    let hosting = UIHostingController(rootView: rootView)
    // Prevent SwiftUI from pushing bars down by ancestor safe area insets during scroll.
    if #available(iOS 16.4, *) {
      hosting.safeAreaRegions = []
    }
    hosting.view.backgroundColor = .clear
    hostingController = hosting
    addSubview(hosting.view)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    hostingController?.view.frame = bounds
  }

  func applyExternalSelection(_ index: Int?) {
    let clamped: Int? = index.flatMap { ($0 >= 0 && $0 < model.bucketCount) ? $0 : nil }
    if model.selectedIndex != clamped {
      model.selectedIndex = clamped
    }
  }

  func update(dataJson: String, gridColorHex: String, ruleColorHex: String) {
    if let parsedGrid = Self.swiftColor(from: gridColorHex) {
      model.gridColor = parsedGrid
    }
    if let parsedRule = Self.swiftColor(from: ruleColorHex) {
      model.ruleColor = parsedRule
    }
    guard let data = dataJson.data(using: .utf8),
          let payload = try? JSONDecoder().decode(ChartPayloadDTO.self, from: data)
    else {
      model.bucketCount = 0
      model.marks = []
      model.gridValues = []
      model.selectedIndex = nil
      return
    }

    var marks: [ChartBarMark] = []
    var peak = 0.0
    for (bucketIndex, bucket) in payload.buckets.enumerated() {
      let positive = bucket.segments.filter { $0.value > 0 }
      if positive.isEmpty {
        marks.append(
          ChartBarMark(
            id: "\(bucketIndex):empty",
            bucketIndex: bucketIndex,
            value: 0,
            color: .clear,
            isTop: false
          ))
      } else {
        var total = 0.0
        for (segIdx, seg) in positive.enumerated() {
          total += seg.value
          marks.append(
            ChartBarMark(
              id: "\(bucketIndex):\(segIdx)",
              bucketIndex: bucketIndex,
              value: seg.value,
              color: Self.swiftColor(from: seg.color) ?? .accentColor,
              isTop: segIdx == positive.count - 1
            ))
        }
        if total > peak { peak = total }
      }
    }

    let resolvedMax = max(payload.maxValue ?? peak, peak, 1.0)
    let sections = max(1, payload.sections ?? 4)
    var grid: [Double] = []
    for i in 0...sections {
      grid.append(resolvedMax * Double(i) / Double(sections))
    }

    model.bucketCount = payload.buckets.count
    model.maxValue = resolvedMax
    model.gridValues = grid
    model.marks = marks
    if let selected = model.selectedIndex, selected >= payload.buckets.count {
      model.selectedIndex = nil
    }
  }

  private static func swiftColor(from hex: String) -> SwiftUI.Color? {
    guard let uiColor = hanzioCssColor(hex) else { return nil }
    return SwiftUI.Color(uiColor)
  }
}

private struct HanzioBarChartSwiftUIView: SwiftUI.View {
  @ObservedObject var model: HanzioBarChartModel
  let onSelect: (Int, Bool) -> Void
  @State private var dragStartX: CGFloat? = nil
  @State private var didScrub = false

  private func resolvePlotFrame(proxy: ChartProxy, geometry: GeometryProxy) -> CGRect {
    if #available(iOS 17.0, *) {
      return proxy.plotFrame.map { geometry[$0] } ?? geometry.frame(in: .local)
    }
    return geometry[proxy.plotAreaFrame]
  }

  var body: some SwiftUI.View {
    Chart {
      ForEach(Array(model.gridValues.enumerated()), id: \.offset) { idx, yVal in
        RuleMark(y: .value("Grid", yVal))
          .foregroundStyle(model.gridColor.opacity(idx == 0 ? 0.9 : 0.5))
          .lineStyle(StrokeStyle(lineWidth: 1))
      }

      if let selected = model.selectedIndex {
        RuleMark(x: .value("Selected", selected))
          .foregroundStyle(model.ruleColor.opacity(0.65))
          .lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3]))
      }

      ForEach(model.marks) { mark in
        BarMark(
          x: .value("Bucket", mark.bucketIndex),
          y: .value("Value", mark.value)
        )
        .foregroundStyle(mark.color)
        .cornerRadius(mark.isTop ? 3 : 0)
        .opacity(
          model.selectedIndex == nil || model.selectedIndex == mark.bucketIndex ? 1.0 : 0.35
        )
      }
    }
    .chartXAxis(.hidden)
    .chartYAxis(.hidden)
    .chartLegend(.hidden)
    .chartXScale(domain: -0.5 ... Double(max(model.bucketCount - 1, 0)) + 0.5)
    .chartYScale(domain: 0 ... model.maxValue)
    .chartPlotStyle { plot in
      plot.padding(.vertical, 0)
    }
    .animation(.easeOut(duration: 0.18), value: model.bucketCount)
    .chartOverlay { proxy in
      GeometryReader { geometry in
        Rectangle()
          .fill(.clear)
          .contentShape(Rectangle())
          .gesture(
            DragGesture(minimumDistance: 0)
              .onChanged { value in
                guard model.bucketCount > 0 else { return }
                let plotFrame = resolvePlotFrame(proxy: proxy, geometry: geometry)
                guard plotFrame.width > 0 else { return }
                if dragStartX == nil {
                  dragStartX = value.startLocation.x
                  didScrub = false
                }
                let dx = abs(value.location.x - (dragStartX ?? value.location.x))
                let dy = abs(value.location.y - value.startLocation.y)
                // Only enter scrub mode on horizontal drags so vertical page scrolling stays crisp.
                if dx > 8 && dx >= dy {
                  didScrub = true
                }
                guard didScrub else { return }
                let relativeX = value.location.x - plotFrame.origin.x
                let ratio = max(0, min(0.9999, relativeX / plotFrame.width))
                let clamped = max(0, min(model.bucketCount - 1, Int(floor(ratio * Double(model.bucketCount)))))
                if model.selectedIndex != clamped {
                  model.selectedIndex = clamped
                  onSelect(clamped, true)
                }
              }
              .onEnded { value in
                defer {
                  dragStartX = nil
                  didScrub = false
                }
                guard model.bucketCount > 0 else { return }
                if !didScrub {
                  let dx = abs(value.translation.width)
                  let dy = abs(value.translation.height)
                  guard dx < 12 && dy < 12 else { return }
                  let plotFrame = resolvePlotFrame(proxy: proxy, geometry: geometry)
                  guard plotFrame.width > 0 else { return }
                  let relativeX = value.location.x - plotFrame.origin.x
                  let ratio = max(0, min(0.9999, relativeX / plotFrame.width))
                  let tapped = max(0, min(model.bucketCount - 1, Int(floor(ratio * Double(model.bucketCount)))))
                  if model.selectedIndex == tapped {
                    model.selectedIndex = nil
                    onSelect(-1, true)
                  } else {
                    model.selectedIndex = tapped
                    onSelect(tapped, true)
                  }
                }
              }
          )
      }
    }
  }
}
