package com.margelo.nitro.hanzio.ota.core

import java.security.KeyFactory
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.util.Base64
import org.json.JSONObject

class HanzioOtaCryptoException(message: String) : Exception(message)

data class HanzioOtaVerifiedEnvelope(
  val rawJsonString: String,
  val jsonObject: JSONObject,
  val revision: Int,
)

object HanzioOtaCrypto {
  private const val HEX_DIGITS = "0123456789abcdef"

  private fun strictInt(obj: JSONObject, key: String): Int? {
    val raw = obj.opt(key) ?: return null
    if (raw is Int) return raw
    if (raw is Number) {
      val d = raw.toDouble()
      val i = raw.toInt()
      if (i.toDouble() == d) return i
    }
    return null
  }

  fun sha256Hex(data: ByteArray): String {
    val digest = MessageDigest.getInstance("SHA-256").digest(data)
    val hex = CharArray(digest.size * 2)
    for ((i, byte) in digest.withIndex()) {
      hex[2 * i] = HEX_DIGITS[(byte.toInt() shr 4) and 0xf]
      hex[2 * i + 1] = HEX_DIGITS[byte.toInt() and 0xf]
    }
    return String(hex)
  }

  fun sha256Hex(input: String): String = sha256Hex(input.toByteArray(Charsets.UTF_8))

  fun verifyEnvelope(
    envelopeData: ByteArray,
    expectedKind: String,
    trustedPublicKeys: Map<String, String>,
    expectedApp: String,
    expectedPlatform: String,
    expectedChannel: String? = null,
    expectedFingerprint: String? = null,
    expectedMajor: Int? = null,
    minRevision: Int = 0,
  ): HanzioOtaVerifiedEnvelope {
    val root =
      try {
        JSONObject(String(envelopeData, Charsets.UTF_8))
      } catch (_: Exception) {
        throw HanzioOtaCryptoException("Malformed OTA signed envelope")
      }

    val payloadB64 = root.optString("payload", "")
    val signatures = root.optJSONArray("signatures")
      ?: throw HanzioOtaCryptoException("Malformed OTA signed envelope")
    if (signatures.length() == 0) {
      throw HanzioOtaCryptoException("OTA envelope has no signatures")
    }

    val rawPayload =
      try {
        Base64.getDecoder().decode(payloadB64.trim())
      } catch (_: Exception) {
        throw HanzioOtaCryptoException("OTA envelope payload is not valid base64")
      }
    if (rawPayload.isEmpty()) {
      throw HanzioOtaCryptoException("OTA envelope payload is empty")
    }

    var verified = false
    val keyFactory = KeyFactory.getInstance("EC")
    for (i in 0 until signatures.length()) {
      val entry = signatures.optJSONObject(i) ?: continue
      val keyId = entry.optString("keyId", "")
      val sigB64 = entry.optString("signature", "")
      val pubB64 = trustedPublicKeys[keyId] ?: continue
      if (sigB64.isEmpty()) continue

      try {
        val spkiBytes = Base64.getDecoder().decode(pubB64.trim())
        val derSigBytes = Base64.getDecoder().decode(sigB64.trim())
        val publicKey = keyFactory.generatePublic(X509EncodedKeySpec(spkiBytes))
        val verifier = Signature.getInstance("SHA256withECDSA")
        verifier.initVerify(publicKey)
        verifier.update(rawPayload)
        if (verifier.verify(derSigBytes)) {
          verified = true
          break
        }
      } catch (_: Exception) {
        // Try remaining signatures during key rotation.
      }
    }

    if (!verified) {
      throw HanzioOtaCryptoException("OTA envelope signature verification failed")
    }

    val jsonString = String(rawPayload, Charsets.UTF_8)
    val obj =
      try {
        JSONObject(jsonString)
      } catch (_: Exception) {
        throw HanzioOtaCryptoException("OTA envelope payload is not valid JSON")
      }

    val schema = strictInt(obj, "schema") ?: -1
    if (schema != 1) {
      throw HanzioOtaCryptoException("Unsupported OTA payload schema: $schema")
    }

    val kind = obj.optString("kind", "")
    if (kind != expectedKind) {
      throw HanzioOtaCryptoException("OTA payload kind mismatch: expected $expectedKind, got $kind")
    }

    val app = obj.optString("app", "")
    if (app != expectedApp) {
      throw HanzioOtaCryptoException("OTA payload app mismatch: expected $expectedApp, got $app")
    }

    val platform = obj.optString("platform", "")
    if (platform != expectedPlatform) {
      throw HanzioOtaCryptoException("OTA payload platform mismatch: expected $expectedPlatform, got $platform")
    }

    if (expectedChannel != null) {
      val channel = obj.optString("channel", "")
      if (channel != expectedChannel) {
        throw HanzioOtaCryptoException("OTA payload channel mismatch: expected $expectedChannel, got $channel")
      }
    }

    if (expectedFingerprint != null) {
      val fp = obj.optString("fingerprint", "")
      if (fp != expectedFingerprint) {
        throw HanzioOtaCryptoException("OTA payload fingerprint mismatch: expected $expectedFingerprint, got $fp")
      }
    }

    if (expectedMajor != null) {
      val actualMajor = strictInt(obj, "major") ?: -1
      if (actualMajor != expectedMajor) {
        throw HanzioOtaCryptoException("OTA payload major mismatch: expected $expectedMajor, got $actualMajor")
      }
    }

    val revision = strictInt(obj, "revision") ?: 0
    if (revision < 1 || (minRevision > 0 && revision < minRevision)) {
      throw HanzioOtaCryptoException("OTA payload revision regression: $revision < $minRevision")
    }

    return HanzioOtaVerifiedEnvelope(
      rawJsonString = jsonString,
      jsonObject = obj,
      revision = revision,
    )
  }
}
