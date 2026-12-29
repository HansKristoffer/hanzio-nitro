package com.margelo.nitro.hanzio.device

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import java.security.Key
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.spec.GCMParameterSpec

/**
 * Keeps small secrets in private preferences, encrypted with a key that never leaves the Android
 * Keystore. Versions up to 0.2.0 stored plain text, which is encrypted the first time this opens.
 */
internal class SecureStore(context: Context) {
  private val prefs = context.getSharedPreferences("${context.packageName}.secure", Context.MODE_PRIVATE)

  /** A Keystore call takes milliseconds, and apps read their session on every request. */
  private val cache = HashMap<String, String>()

  /** Cached AndroidKeyStore key so subsequent reads/writes skip Binder IPC. */
  private var cachedKey: Key? = null

  /** Set once every try failed, so the next reads don't wait for the key again. */
  private var storedKeyFails = false

  init {
    if (!prefs.getBoolean(MIGRATED_KEY, false)) {
      encryptPlainText()
    }
  }

  /** Pre-decrypts stored items off the UI thread so the first JS read hits memory. */
  @Synchronized
  fun warm() {
    for ((name, value) in prefs.all) {
      if (name == MIGRATED_KEY || cache.containsKey(name) || value !is String) continue
      if (!value.startsWith(PREFIX)) {
        cache[name] = value
      } else {
        try {
          cache[name] = decrypt(name, value)
        } catch (error: Exception) {
          Log.w(TAG, "Could not warm secure storage entry", error)
        }
      }
    }
  }

  @Synchronized
  fun get(name: String): String? {
    cache[name]?.let { return it }
    val stored = prefs.getString(name, null) ?: return null
    if (!stored.startsWith(PREFIX)) return stored
    return try {
      decrypt(name, stored).also { cache[name] = it }
    } catch (error: Exception) {
      // Never delete it here. The key may be gone for good, as after a restore on a new phone, but
      // Android's key service can also just be down for a moment, and the two look the same.
      Log.w(TAG, "Could not read from secure storage", error)
      null
    }
  }

  /** Throws when the value could not be stored, so a caller never believes in a lost login. */
  @Synchronized
  fun set(name: String, value: String) {
    val encrypted = encrypt(name, value)
    check(prefs.edit().putString(name, encrypted).putBoolean(MIGRATED_KEY, true).commit()) {
      "Could not write to secure storage"
    }
    cache[name] = value
  }

  @Synchronized
  fun remove(name: String) {
    cache.remove(name)
    check(prefs.edit().remove(name).commit()) { "Could not remove from secure storage" }
  }

  private fun encryptPlainText() {
    try {
      for ((name, value) in prefs.all) {
        if (name == MIGRATED_KEY) continue
        if (value is String && !value.startsWith(PREFIX)) set(name, value)
      }
      prefs.edit().putBoolean(MIGRATED_KEY, true).apply()
    } catch (error: Exception) {
      // Losing the session would be worse. The next app start tries again.
      Log.w(TAG, "Could not encrypt existing secure storage", error)
    }
  }

  private fun encrypt(name: String, value: String): String {
    // Without a working key this makes a new one, so unlike a read it always tries properly.
    storedKeyFails = false
    val cipher = startWithStoredKey { init(Cipher.ENCRYPT_MODE, it) }
      ?: Cipher.getInstance(TRANSFORMATION).apply {
        val fresh = createKey()
        cachedKey = fresh
        init(Cipher.ENCRYPT_MODE, fresh)
      }
    // Ties the value to its name, so stored values can't be swapped.
    cipher.updateAAD(name.toByteArray())
    val sealed = cipher.iv + cipher.doFinal(value.toByteArray())
    return PREFIX + Base64.encodeToString(sealed, Base64.NO_WRAP)
  }

  private fun decrypt(name: String, stored: String): String {
    val sealed = Base64.decode(stored.removePrefix(PREFIX), Base64.NO_WRAP)
    val spec = GCMParameterSpec(TAG_BITS, sealed, 0, IV_BYTES)
    val cipher = checkNotNull(startWithStoredKey { init(Cipher.DECRYPT_MODE, it, spec) }) { "No key fits" }
    cipher.updateAAD(name.toByteArray())
    return String(cipher.doFinal(sealed, IV_BYTES, sealed.size - IV_BYTES))
  }

  /**
   * A cipher that works with the stored key, or `null` if there is no such key. A good key also fails
   * while Android restarts its key service, and replacing it would lock every stored value for good.
   * So as long as there are values, this tries a few times, each time over a new connection.
   */
  private fun startWithStoredKey(start: Cipher.(Key) -> Unit): Cipher? {
    cachedKey?.let { key ->
      try {
        val cipher = Cipher.getInstance(TRANSFORMATION).apply { start(key) }
        storedKeyFails = false
        return cipher
      } catch (_: Exception) {
        cachedKey = null
      }
    }
    val hasValues = prefs.all.values.any { it is String && it.startsWith(PREFIX) }
    repeat(if (hasValues && !storedKeyFails) KEY_ATTEMPTS else 1) { attempt ->
      if (attempt > 0) Thread.sleep(KEY_RETRY_MS)
      try {
        val key = KeyStore.getInstance(KEYSTORE).apply { load(null) }.getKey(KEY_ALIAS, null)
        if (key != null) {
          cachedKey = key
          val cipher = Cipher.getInstance(TRANSFORMATION).apply { start(key) }
          storedKeyFails = false
          return cipher
        }
      } catch (error: Exception) {
        Log.w(TAG, "Could not use the secure storage key", error)
      }
    }
    storedKeyFails = true
    return null
  }

  private fun createKey(): Key {
    val purposes = KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
    val spec = KeyGenParameterSpec.Builder(KEY_ALIAS, purposes)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .build()
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
    generator.init(spec)
    return generator.generateKey()
  }

  private companion object {
    const val TAG = "HanzioDevice"
    const val KEYSTORE = "AndroidKeyStore"
    const val KEY_ALIAS = "hanzio-nitro-device.secure"
    const val TRANSFORMATION = "AES/GCM/NoPadding"
    const val PREFIX = "hanzio:v1:"
    const val MIGRATED_KEY = "hanzio:v1:migrated"
    const val IV_BYTES = 12
    const val TAG_BITS = 128
    const val KEY_ATTEMPTS = 4
    const val KEY_RETRY_MS = 60L
  }
}
