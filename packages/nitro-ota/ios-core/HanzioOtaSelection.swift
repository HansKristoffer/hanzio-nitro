internal import Foundation

public enum HanzioOtaAction: Equatable, Sendable {
  case none
  case install(sha256: String)
  case revertToEmbedded
}

/// `selectOtaAction` from `src/core/selection.ts`, for the check after a crash that can't count on
/// JavaScript. Change them together. `test/parity.json` holds the cases that keep them the same.
public enum HanzioOtaSelection {
  public struct Input {
    public var major: Int
    public var minMajor: Int
    public var activeSha256: String?
    public var pinnedSha256: String?
    public var allowDevMenu: Bool
    public var installId: String
    public var blockedSha256s: Set<String>
    public var includedRelease: String?

    public init(
      major: Int,
      minMajor: Int,
      activeSha256: String?,
      pinnedSha256: String?,
      allowDevMenu: Bool,
      installId: String,
      blockedSha256s: Set<String>,
      includedRelease: String?
    ) {
      self.major = major
      self.minMajor = minMajor
      self.activeSha256 = activeSha256
      self.pinnedSha256 = pinnedSha256
      self.allowDevMenu = allowDevMenu
      self.installId = installId
      self.blockedSha256s = blockedSha256s
      self.includedRelease = includedRelease
    }
  }

  private struct Release {
    let minor: Int
    let gitSha: String
    let sha256: String
    let rollout: Int

    var id: String { "\(minor):\(gitSha):\(sha256)" }
  }

  public static func select(_ input: Input, track: [String: Any]?) -> HanzioOtaAction {
    // Only a new store build helps, and JavaScript shows that screen.
    if input.minMajor > 0 && input.major < input.minMajor { return .none }
    guard let track, int(track["major"]) == input.major else { return .none }

    let releases = (track["releases"] as? [[String: Any]] ?? []).map {
      Release(
        minor: int($0["minor"]) ?? 0,
        gitSha: $0["gitSha"] as? String ?? "",
        sha256: $0["sha256"] as? String ?? "",
        rollout: int($0["rollout"]) ?? 100
      )
    }

    if input.allowDevMenu, let pinned = input.pinnedSha256 {
      if pinned == hanzioOtaEmbeddedTarget {
        return input.activeSha256 == nil ? .none : .revertToEmbedded
      }
      if !input.blockedSha256s.contains(pinned), releases.contains(where: { $0.sha256 == pinned }) {
        return pinned == input.activeSha256 ? .none : .install(sha256: pinned)
      }
    }

    let lastMinor = int(track["lastMinor"]) ?? 0
    let included = releases.indices.first {
      releases[$0].id == input.includedRelease && $0 == lastMinor - releases[$0].minor
    }
    let selected = releases.indices.first { index in
      let release = releases[index]
      if index == included { return true }
      return !input.blockedSha256s.contains(release.sha256)
        && (release.sha256 == input.activeSha256
          || isInRollout(installId: input.installId, sha256: release.sha256, rollout: release.rollout))
    }
    if let selected, releases[selected].sha256 == input.activeSha256 { return .none }
    guard let selected, selected != included else {
      return input.activeSha256 == nil ? .none : .revertToEmbedded
    }
    return .install(sha256: releases[selected].sha256)
  }

  public static func isInRollout(installId: String, sha256: String, rollout: Int) -> Bool {
    rollout >= 100 || (rollout > 0 && rolloutBucket(installId: installId, sha256: sha256) < rollout)
  }

  public static func rolloutBucket(installId: String, sha256: String) -> Int {
    let digest = HanzioOtaCrypto.sha256Hex("\(installId):\(sha256)")
    return (Int(digest.prefix(8), radix: 16) ?? 0) % 100
  }

  private static func int(_ value: Any?) -> Int? {
    (value as? NSNumber)?.intValue
  }
}
