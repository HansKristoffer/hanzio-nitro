internal import Foundation
internal import HanzioWidgetModels
internal import NitroModules

#if canImport(WidgetKit)
internal import WidgetKit
#endif

#if canImport(ActivityKit) && os(iOS)
internal import ActivityKit
#endif

final class HybridHanzioWidgets: HybridHanzioWidgetsSpec {
  private var pushTokenCallback: (any Callback<(String, String), Void>)?
  private var pushToStartCallback: (any Callback<(String), Void>)?
  private var tokenTasks: [String: Task<Void, Never>] = [:]
  private var pushToStartTask: Task<Void, Never>?

  deinit {
    for task in tokenTasks.values {
      task.cancel()
    }
    pushToStartTask?.cancel()
  }

  // MARK: - App Group Widget Data

  func setWidgetItem(suiteName: String, key: String, value: String) throws {
    UserDefaults(suiteName: suiteName)?.set(value, forKey: key)
  }

  func getWidgetItem(suiteName: String, key: String) throws -> String? {
    UserDefaults(suiteName: suiteName)?.string(forKey: key)
  }

  func removeWidgetItem(suiteName: String, key: String) throws {
    UserDefaults(suiteName: suiteName)?.removeObject(forKey: key)
  }

  func reloadAllTimelines() throws {
    #if canImport(WidgetKit)
      WidgetCenter.shared.reloadAllTimelines()
    #endif
  }

  func reloadTimelines(ofKind: String) throws {
    #if canImport(WidgetKit)
      WidgetCenter.shared.reloadTimelines(ofKind: ofKind)
    #else
      _ = ofKind
    #endif
  }

  // MARK: - Generic ActivityKit Live Activities

  func isLiveActivitySupported() throws -> Bool {
    #if canImport(ActivityKit) && os(iOS)
      if #available(iOS 16.2, *) {
        return ActivityAuthorizationInfo().areActivitiesEnabled
      }
    #endif
    return false
  }

  func startLiveActivity(input: StartLiveActivityInput) throws -> any Promise<LiveActivityHandle> {
    Promise.async {
      #if canImport(ActivityKit) && os(iOS)
        guard #available(iOS 16.2, *) else {
          throw NSError(
            domain: "HanzioWidgets",
            code: 1,
            userInfo: [NSLocalizedDescriptionKey: "Live Activities require iOS 16.2 or newer"]
          )
        }
        let attrs = HanzioLiveActivityAttributes(kind: input.kind, title: input.title)
        let state = HanzioLiveActivityAttributes.ContentState(
          subtitle: input.subtitle,
          status: input.status,
          startsAt: input.startsAtEpochMs > 0
            ? Date(timeIntervalSince1970: input.startsAtEpochMs / 1000.0) : nil,
          endsAt: input.endsAtEpochMs > 0
            ? Date(timeIntervalSince1970: input.endsAtEpochMs / 1000.0) : nil,
          progress: input.progress >= 0 ? input.progress : nil,
          payloadJson: input.payloadJson
        )
        let content = ActivityContent(state: state, staleDate: state.endsAt)
        let activity = try Activity.request(
          attributes: attrs,
          content: content,
          pushType: input.enablePushToken ? .token : nil
        )
        let initialToken = activity.pushToken.map { Self.hexString($0) } ?? ""
        if input.enablePushToken {
          self.observePushTokens(for: activity)
        }
        return LiveActivityHandle(id: activity.id, pushToken: initialToken)
      #else
        throw NSError(
          domain: "HanzioWidgets",
          code: 1,
          userInfo: [NSLocalizedDescriptionKey: "Live Activities are only supported on iOS"]
        )
      #endif
    }
  }

  func updateLiveActivity(
    activityId: String,
    state: LiveActivityStateInput
  ) throws -> any Promise<Bool> {
    Promise.async {
      #if canImport(ActivityKit) && os(iOS)
        guard #available(iOS 16.2, *) else { return false }
        guard let activity = Activity<HanzioLiveActivityAttributes>.activities.first(
          where: { $0.id == activityId }
        ) else {
          return false
        }
        let next = HanzioLiveActivityAttributes.ContentState(
          subtitle: state.subtitle,
          status: state.status,
          startsAt: state.startsAtEpochMs > 0
            ? Date(timeIntervalSince1970: state.startsAtEpochMs / 1000.0) : nil,
          endsAt: state.endsAtEpochMs > 0
            ? Date(timeIntervalSince1970: state.endsAtEpochMs / 1000.0) : nil,
          progress: state.progress >= 0 ? state.progress : nil,
          payloadJson: state.payloadJson
        )
        let staleDate = state.staleAtEpochMs > 0
          ? Date(timeIntervalSince1970: state.staleAtEpochMs / 1000.0)
          : next.endsAt
        await activity.update(ActivityContent(state: next, staleDate: staleDate))
        return true
      #else
        _ = activityId
        _ = state
        return false
      #endif
    }
  }

  func endLiveActivity(activityId: String, dismissalPolicy: String) throws -> any Promise<Bool> {
    Promise.async {
      #if canImport(ActivityKit) && os(iOS)
        guard #available(iOS 16.2, *) else { return false }
        guard let activity = Activity<HanzioLiveActivityAttributes>.activities.first(
          where: { $0.id == activityId }
        ) else {
          return false
        }
        let policy: ActivityUIDismissalPolicy
        switch dismissalPolicy {
        case "immediate": policy = .immediate
        default: policy = .default
        }
        await activity.end(nil, dismissalPolicy: policy)
        self.tokenTasks[activityId]?.cancel()
        self.tokenTasks.removeValue(forKey: activityId)
        return true
      #else
        _ = activityId
        _ = dismissalPolicy
        return false
      #endif
    }
  }

  func listActiveLiveActivityIds() throws -> [String] {
    #if canImport(ActivityKit) && os(iOS)
      if #available(iOS 16.2, *) {
        return Activity<HanzioLiveActivityAttributes>.activities.map(\.id)
      }
    #endif
    return []
  }

  func setPushTokenListener(callback: (any Callback<(String, String), Void>)?) throws {
    pushTokenCallback = callback
    #if canImport(ActivityKit) && os(iOS)
      if callback != nil, #available(iOS 16.2, *) {
        for activity in Activity<HanzioLiveActivityAttributes>.activities {
          observePushTokens(for: activity)
        }
      }
    #endif
  }

  func setPushToStartTokenListener(callback: (any Callback<(String), Void>)?) throws {
    pushToStartCallback = callback
    pushToStartTask?.cancel()
    pushToStartTask = nil

    #if canImport(ActivityKit) && os(iOS)
      guard callback != nil else { return }
      if #available(iOS 17.2, *) {
        pushToStartTask = Task { [weak self] in
          for await tokenData in Activity<HanzioLiveActivityAttributes>.pushToStartTokenUpdates {
            guard !Task.isCancelled else { break }
            let hex = Self.hexString(tokenData)
            self?.pushToStartCallback?.callAndForget(hex)
          }
        }
      }
    #endif
  }

  #if canImport(ActivityKit) && os(iOS)
  @available(iOS 16.2, *)
  private func observePushTokens(for activity: Activity<HanzioLiveActivityAttributes>) {
    let id = activity.id
    tokenTasks[id]?.cancel()
    tokenTasks[id] = Task { [weak self] in
      for await tokenData in activity.pushTokenUpdates {
        guard !Task.isCancelled else { break }
        let hex = Self.hexString(tokenData)
        self?.pushTokenCallback?.callAndForget((id, hex))
      }
    }
  }
  #endif

  private static func hexString(_ data: Data) -> String {
    data.map { String(format: "%02x", $0) }.joined()
  }
}
