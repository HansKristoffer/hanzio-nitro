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
  private static let widgetQueue = DispatchQueue(
    label: "com.hanzio.nitro.widgets",
    qos: .utility
  )
  private static let lock = NSLock()
  private static var lastPublishedByKey: [String: String] = [:]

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
    let cacheKey = "\(suiteName)::\(key)"
    Self.lock.lock()
    Self.lastPublishedByKey.removeValue(forKey: cacheKey)
    Self.lock.unlock()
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

  func publishWidgetSnapshot(suiteName: String, key: String, kind: String, json: String) throws {
    let cacheKey = "\(suiteName)::\(key)"
    Self.lock.lock()
    let unchanged = Self.lastPublishedByKey[cacheKey] == json
    if !unchanged {
      Self.lastPublishedByKey[cacheKey] = json
    }
    Self.lock.unlock()
    guard !unchanged else { return }

    Self.widgetQueue.async {
      UserDefaults(suiteName: suiteName)?.set(json, forKey: key)
      #if canImport(WidgetKit)
        if kind.isEmpty {
          WidgetCenter.shared.reloadAllTimelines()
        } else {
          WidgetCenter.shared.reloadTimelines(ofKind: kind)
        }
      #endif
    }
  }

  func hasInstalledWidget(kind: String) throws -> any Promise<Bool> {
    Promise.async {
      #if canImport(WidgetKit)
        return await withCheckedContinuation { continuation in
          WidgetCenter.shared.getCurrentConfigurations { result in
            switch result {
            case .success(let widgets):
              continuation.resume(returning: widgets.contains { $0.kind == kind })
            case .failure:
              continuation.resume(returning: true)
            }
          }
        }
      #else
        _ = kind
        return false
      #endif
    }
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
          startsAtEpochMs: input.startsAtEpochMs > 0 ? input.startsAtEpochMs : nil,
          endsAtEpochMs: input.endsAtEpochMs > 0 ? input.endsAtEpochMs : nil,
          progress: input.progress >= 0 ? input.progress : nil,
          payloadJson: input.payloadJson
        )
        let content = ActivityContent(state: state, staleDate: state.endsAtDate)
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
          startsAtEpochMs: state.startsAtEpochMs > 0 ? state.startsAtEpochMs : nil,
          endsAtEpochMs: state.endsAtEpochMs > 0 ? state.endsAtEpochMs : nil,
          progress: state.progress >= 0 ? state.progress : nil,
          payloadJson: state.payloadJson
        )
        let staleDate = state.staleAtEpochMs > 0
          ? Date(timeIntervalSince1970: state.staleAtEpochMs / 1000.0)
          : next.endsAtDate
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
        let policy: ActivityUIDismissalPolicy = dismissalPolicy == "immediate" ? .immediate : .default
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

  func endAllLiveActivities() throws -> any Promise<Void> {
    Promise.async {
      #if canImport(ActivityKit) && os(iOS)
        guard #available(iOS 16.2, *) else { return }
        for activity in Activity<HanzioLiveActivityAttributes>.activities {
          await activity.end(nil, dismissalPolicy: .immediate)
          self.tokenTasks[activity.id]?.cancel()
          self.tokenTasks.removeValue(forKey: activity.id)
        }
      #endif
    }
  }

  func dismissEndedLiveActivities() throws {
    #if canImport(ActivityKit) && os(iOS)
      guard #available(iOS 16.2, *) else { return }
      let ended = Activity<HanzioLiveActivityAttributes>.activities.filter {
        $0.activityState == .ended
      }
      guard !ended.isEmpty else { return }
      Task {
        for activity in ended {
          await activity.end(nil, dismissalPolicy: .immediate)
        }
      }
    #endif
  }

  func listActiveLiveActivityIds() throws -> [String] {
    #if canImport(ActivityKit) && os(iOS)
      if #available(iOS 16.2, *) {
        return Activity<HanzioLiveActivityAttributes>.activities
          .filter { $0.activityState == .active || $0.activityState == .stale }
          .map(\.id)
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
