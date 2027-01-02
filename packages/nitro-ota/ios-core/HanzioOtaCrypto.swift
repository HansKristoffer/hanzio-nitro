internal import CryptoKit
public import Foundation

public enum HanzioOtaCryptoError: Error, LocalizedError, Equatable {
  case malformedEnvelope
  case emptySignatures
  case invalidPayloadBase64
  case signatureVerificationFailed
  case invalidPayloadJson
  case schemaMismatch(Int)
  case kindMismatch(expected: String, actual: String)
  case fieldMismatch(field: String, expected: String, actual: String)
  case revisionRegression(actual: Int, minExpected: Int)

  public var errorDescription: String? {
    switch self {
    case .malformedEnvelope: return "Malformed OTA signed envelope"
    case .emptySignatures: return "OTA envelope has no signatures"
    case .invalidPayloadBase64: return "OTA envelope payload is not valid base64"
    case .signatureVerificationFailed: return "OTA envelope signature verification failed"
    case .invalidPayloadJson: return "OTA envelope payload is not valid JSON"
    case .schemaMismatch(let s): return "Unsupported OTA payload schema: \(s)"
    case .kindMismatch(let e, let a): return "OTA payload kind mismatch: expected \(e), got \(a)"
    case .fieldMismatch(let f, let e, let a): return "OTA payload \(f) mismatch: expected \(e), got \(a)"
    case .revisionRegression(let a, let m): return "OTA payload revision regression: \(a) < \(m)"
    }
  }
}

public struct HanzioOtaVerifiedEnvelope: @unchecked Sendable {
  public let rawJsonString: String
  public let jsonObject: [String: Any]
  public let revision: Int

  public init(rawJsonString: String, jsonObject: [String: Any], revision: Int) {
    self.rawJsonString = rawJsonString
    self.jsonObject = jsonObject
    self.revision = revision
  }
}

private func strictInt(_ value: Any?) -> Int? {
  guard let num = value as? NSNumber else { return nil }
  #if canImport(CoreFoundation)
  if CFGetTypeID(num) == CFBooleanGetTypeID() {
    return nil
  }
  #endif
  let d = num.doubleValue
  let i = num.intValue
  return Double(i) == d ? i : nil
}

public enum HanzioOtaCrypto {
  public static func sha256Hex(_ data: Data) -> String {
    let digits = Array("0123456789abcdef".utf8)
    let hex = SHA256.hash(data: data).flatMap { [digits[Int($0 >> 4)], digits[Int($0 & 0xf)]] }
    return String(decoding: hex, as: UTF8.self)
  }

  public static func sha256Hex(_ string: String) -> String {
    sha256Hex(Data(string.utf8))
  }

  public static func verifyEnvelope(
    envelopeData: Data,
    expectedKind: String,
    trustedPublicKeys: [String: String],
    expectedApp: String,
    expectedPlatform: String,
    expectedChannel: String? = nil,
    expectedFingerprint: String? = nil,
    expectedMajor: Int? = nil,
    minRevision: Int = 0
  ) throws -> HanzioOtaVerifiedEnvelope {
    guard
      let root = try? JSONSerialization.jsonObject(with: envelopeData) as? [String: Any],
      let payloadB64 = root["payload"] as? String,
      let sigEntries = root["signatures"] as? [[String: Any]]
    else {
      throw HanzioOtaCryptoError.malformedEnvelope
    }

    guard !sigEntries.isEmpty else {
      throw HanzioOtaCryptoError.emptySignatures
    }

    guard let rawPayload = Data(base64Encoded: payloadB64), !rawPayload.isEmpty else {
      throw HanzioOtaCryptoError.invalidPayloadBase64
    }

    var verified = false
    for entry in sigEntries {
      guard
        let keyId = entry["keyId"] as? String,
        let sigB64 = entry["signature"] as? String,
        let pubB64 = trustedPublicKeys[keyId],
        let spkiData = Data(base64Encoded: pubB64.trimmingCharacters(in: .whitespacesAndNewlines)),
        let derSig = Data(base64Encoded: sigB64.trimmingCharacters(in: .whitespacesAndNewlines))
      else {
        continue
      }
      if let publicKey = try? P256.Signing.PublicKey(derRepresentation: spkiData),
         let signature = try? P256.Signing.ECDSASignature(derRepresentation: derSig),
         publicKey.isValidSignature(signature, for: rawPayload) {
        verified = true
        break
      }
    }

    guard verified else {
      throw HanzioOtaCryptoError.signatureVerificationFailed
    }

    guard
      let jsonString = String(data: rawPayload, encoding: .utf8),
      let jsonObject = try? JSONSerialization.jsonObject(with: rawPayload) as? [String: Any]
    else {
      throw HanzioOtaCryptoError.invalidPayloadJson
    }

    let schema = strictInt(jsonObject["schema"]) ?? -1
    guard schema == 1 else {
      throw HanzioOtaCryptoError.schemaMismatch(schema)
    }

    let kind = jsonObject["kind"] as? String ?? ""
    guard kind == expectedKind else {
      throw HanzioOtaCryptoError.kindMismatch(expected: expectedKind, actual: kind)
    }

    let app = jsonObject["app"] as? String ?? ""
    guard app == expectedApp else {
      throw HanzioOtaCryptoError.fieldMismatch(field: "app", expected: expectedApp, actual: app)
    }

    let platform = jsonObject["platform"] as? String ?? ""
    guard platform == expectedPlatform else {
      throw HanzioOtaCryptoError.fieldMismatch(field: "platform", expected: expectedPlatform, actual: platform)
    }

    if let expectedChannel {
      let channel = jsonObject["channel"] as? String ?? ""
      guard channel == expectedChannel else {
        throw HanzioOtaCryptoError.fieldMismatch(field: "channel", expected: expectedChannel, actual: channel)
      }
    }

    if let expectedFingerprint {
      let fp = jsonObject["fingerprint"] as? String ?? ""
      guard fp == expectedFingerprint else {
        throw HanzioOtaCryptoError.fieldMismatch(field: "fingerprint", expected: expectedFingerprint, actual: fp)
      }
    }

    if let expectedMajor {
      let actualMajor = strictInt(jsonObject["major"]) ?? -1
      guard actualMajor == expectedMajor else {
        throw HanzioOtaCryptoError.fieldMismatch(
          field: "major",
          expected: String(expectedMajor),
          actual: String(actualMajor)
        )
      }
    }

    let revision = strictInt(jsonObject["revision"]) ?? 0
    guard revision >= 1 else {
      throw HanzioOtaCryptoError.revisionRegression(actual: revision, minExpected: 1)
    }
    if minRevision > 0 && revision < minRevision {
      throw HanzioOtaCryptoError.revisionRegression(actual: revision, minExpected: minRevision)
    }

    return HanzioOtaVerifiedEnvelope(
      rawJsonString: jsonString,
      jsonObject: jsonObject,
      revision: revision
    )
  }
}
