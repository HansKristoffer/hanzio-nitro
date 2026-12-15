package com.margelo.nitro.hanzio.sync

import com.margelo.nitro.core.Promise
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject

class HybridHanzioSync : HybridHanzioSyncSpec() {
  private class ActiveRequest(
    val group: String,
    val cancelled: AtomicBoolean = AtomicBoolean(false),
    @Volatile var conn: HttpURLConnection? = null,
  )

  private val activeRequests = ConcurrentHashMap<String, ActiveRequest>()
  private val warmExecutor = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "hanzio-sync-warm").apply { isDaemon = true }
  }

  override fun fetchIfChanged(request: SyncFetchRequest): Promise<SyncFetchResult> =
    Promise.async {
      val startedNs = System.nanoTime()
      val parsedUrl = URL(request.url)
      val protocol = parsedUrl.protocol.lowercase()
      if (protocol != "http" && protocol != "https") {
        throw IllegalArgumentException("HanzioSync only supports http/https URLs: ${request.url}")
      }

      val active = ActiveRequest(group = request.group)
      activeRequests[request.requestId] = active

      var conn: HttpURLConnection? = null
      try {
        if (active.cancelled.get()) {
          return@async cancelledResult(request, elapsedMs(startedNs))
        }

        val timeoutMs = maxOf(500, request.timeoutMs.toInt())
        val connection = (parsedUrl.openConnection() as HttpURLConnection).apply {
          requestMethod = "GET"
          instanceFollowRedirects = true
          useCaches = false
          connectTimeout = timeoutMs
          readTimeout = timeoutMs
        }
        conn = connection
        active.conn = connection

        var hasIfNoneMatch = false
        if (request.headersJson.isNotEmpty()) {
          try {
            val headers = JSONObject(request.headersJson)
            val keys = headers.keys()
            while (keys.hasNext()) {
              val key = keys.next()
              val value = headers.optString(key, "")
              if (!headers.isNull(key)) {
                connection.setRequestProperty(key, value)
                if (key.equals("If-None-Match", ignoreCase = true)) {
                  hasIfNoneMatch = true
                }
              }
            }
          } catch (_: Exception) {
            // Ignore malformed headersJson; caller always passes JSON.stringify(headers).
          }
        }

        if (!hasIfNoneMatch && request.knownEtag.isNotEmpty()) {
          connection.setRequestProperty("If-None-Match", request.knownEtag)
        }

        if (active.cancelled.get()) {
          return@async cancelledResult(request, elapsedMs(startedNs))
        }

        val status = connection.responseCode
        val responseEtag = connection.getHeaderField("ETag") ?: ""

        if (active.cancelled.get()) {
          return@async cancelledResult(request, elapsedMs(startedNs))
        }

        if (status == HttpURLConnection.HTTP_NOT_MODIFIED) {
          return@async SyncFetchResult(
            status = 304.0,
            unchanged = true,
            cancelled = false,
            hash = request.knownHash,
            etag = responseEtag.ifEmpty { request.knownEtag },
            body = "",
            durationMs = elapsedMs(startedNs),
          )
        }

        if (status in 200..299) {
          val stream = connection.inputStream
          val digest = MessageDigest.getInstance("SHA-256")
          val bytes = readAndHash(stream, digest, active)
            ?: return@async cancelledResult(request, elapsedMs(startedNs))

          val hashHex = toHex(digest.digest())
          if (request.knownHash.isNotEmpty() && hashHex == request.knownHash) {
            return@async SyncFetchResult(
              status = status.toDouble(),
              unchanged = true,
              cancelled = false,
              hash = hashHex,
              etag = responseEtag,
              body = "",
              durationMs = elapsedMs(startedNs),
            )
          }

          return@async SyncFetchResult(
            status = status.toDouble(),
            unchanged = false,
            cancelled = false,
            hash = hashHex,
            etag = responseEtag,
            body = String(bytes, Charsets.UTF_8),
            durationMs = elapsedMs(startedNs),
          )
        }

        val errBytes = connection.errorStream?.use { readAll(it, active) } ?: ByteArray(0)
        if (active.cancelled.get()) {
          return@async cancelledResult(request, elapsedMs(startedNs))
        }

        SyncFetchResult(
          status = status.toDouble(),
          unchanged = false,
          cancelled = false,
          hash = "",
          etag = responseEtag,
          body = String(errBytes, Charsets.UTF_8),
          durationMs = elapsedMs(startedNs),
        )
      } catch (e: Exception) {
        if (active.cancelled.get()) {
          return@async cancelledResult(request, elapsedMs(startedNs))
        }
        throw e
      } finally {
        activeRequests.remove(request.requestId, active)
        try {
          conn?.disconnect()
        } catch (_: Throwable) {
          // Ignore socket teardown failures.
        }
      }
    }

  override fun cancel(requestId: String) {
    val active = activeRequests.remove(requestId) ?: return
    active.cancelled.set(true)
    try {
      active.conn?.disconnect()
    } catch (_: Throwable) {
      // Ignore socket teardown failures.
    }
  }

  override fun cancelGroup(group: String) {
    val matching = activeRequests.entries.filter { it.value.group == group }
    for ((id, active) in matching) {
      activeRequests.remove(id, active)
      active.cancelled.set(true)
      try {
        active.conn?.disconnect()
      } catch (_: Throwable) {
        // Ignore socket teardown failures.
      }
    }
  }

  override fun warmOrigin(origin: String) {
    val parsed = try {
      URL(origin)
    } catch (_: Exception) {
      return
    }
    val protocol = parsed.protocol.lowercase()
    if (protocol != "http" && protocol != "https") return

    warmExecutor.execute {
      var conn: HttpURLConnection? = null
      try {
        conn = (parsed.openConnection() as HttpURLConnection).apply {
          requestMethod = "HEAD"
          useCaches = false
          connectTimeout = 5_000
          readTimeout = 5_000
        }
        conn.responseCode
      } catch (_: Throwable) {
        // Best-effort TCP/TLS/HTTP2 warm-up only.
      } finally {
        try {
          conn?.disconnect()
        } catch (_: Throwable) {
          // Ignore teardown failures.
        }
      }
    }
  }

  private fun readAndHash(
    stream: InputStream,
    digest: MessageDigest,
    active: ActiveRequest,
  ): ByteArray? {
    stream.use { input ->
      val out = ByteArrayOutputStream()
      val buf = ByteArray(16 * 1024)
      while (true) {
        if (active.cancelled.get()) return null
        val n = input.read(buf)
        if (n < 0) break
        if (n > 0) {
          digest.update(buf, 0, n)
          out.write(buf, 0, n)
        }
      }
      if (active.cancelled.get()) return null
      return out.toByteArray()
    }
  }

  private fun readAll(stream: InputStream, active: ActiveRequest): ByteArray {
    val out = ByteArrayOutputStream()
    val buf = ByteArray(8 * 1024)
    while (true) {
      if (active.cancelled.get()) return ByteArray(0)
      val n = stream.read(buf)
      if (n < 0) break
      if (n > 0) out.write(buf, 0, n)
    }
    return out.toByteArray()
  }

  private fun cancelledResult(request: SyncFetchRequest, durationMs: Double): SyncFetchResult =
    SyncFetchResult(
      status = 0.0,
      unchanged = false,
      cancelled = true,
      hash = request.knownHash,
      etag = request.knownEtag,
      body = "",
      durationMs = durationMs,
    )

  private fun elapsedMs(startedNs: Long): Double =
    maxOf(0.0, (System.nanoTime() - startedNs) / 1_000_000.0)

  private fun toHex(bytes: ByteArray): String {
    val hex = CharArray(bytes.size * 2)
    val digits = "0123456789abcdef"
    for (i in bytes.indices) {
      val v = bytes[i].toInt() and 0xff
      hex[i * 2] = digits[v ushr 4]
      hex[i * 2 + 1] = digits[v and 0x0f]
    }
    return String(hex)
  }

  companion object : HybridHanzioSyncSpec.Companion {
    override fun constructor(): HybridHanzioSync = HybridHanzioSync()
  }
}
