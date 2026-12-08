import Foundation

#if canImport(ActivityKit) && os(iOS)
import ActivityKit

/// Generic Live Activity attributes shared between the host NitroUI app and its
/// iOS Widget Extension. Timestamps are stored as Unix epoch milliseconds (`Double?`)
/// rather than Swift `Date` so remote APNs JSON pushes avoid Swift's 2001 reference-date trap.
@available(iOS 16.2, *)
public struct HanzioLiveActivityAttributes: ActivityAttributes {
  public struct ContentState: Codable, Hashable, Sendable {
    public var subtitle: String
    public var status: String
    public var startsAtEpochMs: Double?
    public var endsAtEpochMs: Double?
    public var progress: Double?
    public var payloadJson: String

    public init(
      subtitle: String = "",
      status: String = "",
      startsAtEpochMs: Double? = nil,
      endsAtEpochMs: Double? = nil,
      progress: Double? = nil,
      payloadJson: String = "{}"
    ) {
      self.subtitle = subtitle
      self.status = status
      self.startsAtEpochMs = startsAtEpochMs
      self.endsAtEpochMs = endsAtEpochMs
      self.progress = progress
      self.payloadJson = payloadJson
    }

    public var startsAtDate: Date? {
      startsAtEpochMs.flatMap { $0 > 0 ? Date(timeIntervalSince1970: $0 / 1000.0) : nil }
    }

    public var endsAtDate: Date? {
      endsAtEpochMs.flatMap { $0 > 0 ? Date(timeIntervalSince1970: $0 / 1000.0) : nil }
    }

    /// Decodes `payloadJson` into an app-defined `Decodable` struct inside SwiftUI widgets.
    public func decodePayload<T: Decodable>(_ type: T.Type) -> T? {
      guard let data = payloadJson.data(using: .utf8) else { return nil }
      return try? JSONDecoder().decode(type, from: data)
    }
  }

  public var kind: String
  public var title: String

  public init(kind: String, title: String) {
    self.kind = kind
    self.title = title
  }
}
#endif

/// Lightweight App Group reader for SwiftUI Widget Extensions so widgets can
/// read typed JSON written by `setWidgetData(...)` from TypeScript.
public enum HanzioWidgetStore {
  public static func readString(suiteName: String, key: String) -> String? {
    UserDefaults(suiteName: suiteName)?.string(forKey: key)
  }

  public static func readJSON<T: Decodable>(
    _ type: T.Type,
    suiteName: String,
    key: String
  ) -> T? {
    guard let raw = readString(suiteName: suiteName, key: key),
          let data = raw.data(using: .utf8) else {
      return nil
    }
    return try? JSONDecoder().decode(type, from: data)
  }
}
