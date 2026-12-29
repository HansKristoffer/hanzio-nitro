package com.margelo.nitro.hanzio.sync

import com.margelo.nitro.core.Promise
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.GZIPInputStream
import org.json.JSONObject

class HybridHanzioSync : HybridHanzioSyncSpec() {
  private class ActiveRequest(
    val group: String,
    val cancelled: AtomicBoolean = AtomicBoolean(false),
    @Volatile var conn: HttpURLConnection? = null,
  ) {
    private var workerThread: Thread? = null

    @Synchronized
    fun bindThread() {
      workerThread = Thread.currentThread()
    }

    /** Also clears a late interrupt, because the next request to run on this pooled thread would get it. */
    @Synchronized
    fun releaseThread() {
      workerThread = null
      Thread.interrupted()
    }

    @Synchronized
    fun interruptThread() {
      workerThread?.interrupt()
    }
  }

  private val activeRequests = ConcurrentHashMap<String, ActiveRequest>()

  override fun fetchIfChanged(request: SyncFetchRequest): Promise<SyncFetchResult> {
    val startedNs = System.nanoTime()
    val initialUrl = URL(request.url)
    val initialProto = initialUrl.protocol.lowercase()
    if (initialProto != "http" && initialProto != "https") {
      throw IllegalArgumentException("HanzioSync only supports http/https URLs: ${request.url}")
    }

    val initialMethod = normalizeMethod(request.method)
    val initialBodyBytes = if (initialMethod == "POST") request.body.toByteArray(Charsets.UTF_8) else null
    val headers = parseHeaders(request.headersJson)
    val timeoutMs = clampTimeoutMs(request.timeoutMs)

    // Register synchronously BEFORE dispatching to IO thread so same-tick cancel()/cancelGroup() never races.
    val active = ActiveRequest(group = request.group)
    activeRequests[request.requestId] = active

    // Use Promise.parallel (Dispatchers.IO) so blocking HttpURLConnection I/O never starves Dispatchers.Default.
    return Promise.parallel {
      active.bindThread()
      val deadlineNs = startedNs + timeoutMs.toLong() * 1_000_000L
      var conn: HttpURLConnection? = null
      var keepAliveSafe = false

      try {
        if (active.cancelled.get()) {
          return@parallel cancelledResult(request, elapsedMs(startedNs))
        }

        var currentUrl = initialUrl
        var currentMethod = initialMethod
        var currentBodyBytes = initialBodyBytes
        var currentHeaders = headers
        var redirectCount = 0

        while (true) {
          val remainingMs = remainingTimeoutMs(deadlineNs)
          if (remainingMs <= 0) {
            throw IOException("HanzioSync request timed out after ${timeoutMs}ms: ${request.url}")
          }

          val connection = (currentUrl.openConnection() as HttpURLConnection).apply {
            requestMethod = currentMethod
            instanceFollowRedirects = false
            useCaches = false
            connectTimeout = remainingMs
            readTimeout = remainingMs
            if (currentMethod == "POST" && currentBodyBytes != null) {
              doOutput = true
              setFixedLengthStreamingMode(currentBodyBytes.size)
            }
          }
          conn = connection
          active.conn = connection

          var hasIfNoneMatch = false
          for ((key, value) in currentHeaders) {
            connection.setRequestProperty(key, value)
            if (key.equals("If-None-Match", ignoreCase = true)) {
              hasIfNoneMatch = true
            }
          }
          if (!hasIfNoneMatch && request.knownEtag.isNotEmpty()) {
            connection.setRequestProperty("If-None-Match", request.knownEtag)
          }

          if (active.cancelled.get()) {
            return@parallel cancelledResult(request, elapsedMs(startedNs))
          }

          if (currentMethod == "POST" && currentBodyBytes != null) {
            connection.outputStream.use { out ->
              if (currentBodyBytes.isNotEmpty()) {
                out.write(currentBodyBytes)
              }
              out.flush()
            }
          }

          if (active.cancelled.get()) {
            return@parallel cancelledResult(request, elapsedMs(startedNs))
          }

          val status = connection.responseCode

          if (active.cancelled.get()) {
            return@parallel cancelledResult(request, elapsedMs(startedNs))
          }

          if (isRedirect(status)) {
            val location = connection.getHeaderField("Location")
            drainAndCloseQuietly(connection)
            if (location.isNullOrEmpty() || redirectCount >= MAX_REDIRECTS) {
              throw IOException("HanzioSync redirect limit or missing Location header (HTTP $status)")
            }
            val nextUrl = URL(currentUrl, location)
            val nextProto = nextUrl.protocol.lowercase()
            if (nextProto != "http" && nextProto != "https") {
              throw IllegalArgumentException("HanzioSync refused redirect to non-HTTP protocol: $nextProto")
            }
            if (currentUrl.protocol.equals("https", ignoreCase = true) && nextProto == "http") {
              throw SecurityException("HanzioSync refused HTTPS -> HTTP downgrade redirect")
            }
            if (!isSameOrigin(currentUrl, nextUrl)) {
              currentHeaders = currentHeaders.filterNot { (k, _) ->
                SENSITIVE_HEADERS.contains(k.lowercase())
              }
            }
            // Match RFC 9110: 301/302/303 convert POST -> GET and drop the body; 307/308 preserve both.
            if (currentMethod == "POST" && (status == 301 || status == 302 || status == 303)) {
              currentMethod = "GET"
              currentBodyBytes = null
              currentHeaders = currentHeaders.filterNot { (k, _) ->
                k.equals("content-type", ignoreCase = true) ||
                  k.equals("content-length", ignoreCase = true)
              }
            }
            currentUrl = nextUrl
            redirectCount += 1
            conn = null
            active.conn = null
            continue
          }

          val responseEtag = connection.getHeaderField("ETag") ?: ""

          if (status == HttpURLConnection.HTTP_NOT_MODIFIED) {
            drainAndCloseQuietly(connection)
            keepAliveSafe = true
            return@parallel SyncFetchResult(
              status = 304.0,
              unchanged = true,
              cancelled = false,
              hash = request.knownHash,
              etag = responseEtag.ifEmpty { request.knownEtag },
              body = "",
              durationMs = elapsedMs(startedNs),
            )
          }

          val isGzip = connection.contentEncoding?.equals("gzip", ignoreCase = true) == true

          if (status in 200..299) {
            val contentLength = connection.contentLengthLong
            if (!isGzip && contentLength > MAX_2XX_BYTES) {
              throw IOException("HanzioSync response exceeded maximum allowed size ($MAX_2XX_BYTES bytes)")
            }
            val rawStream = connection.inputStream
            val stream: InputStream = if (isGzip) GZIPInputStream(rawStream) else rawStream
            val digest = MessageDigest.getInstance("SHA-256")
            val bytes = readAndHash(stream, digest, active, deadlineNs, MAX_2XX_BYTES)
              ?: return@parallel cancelledResult(request, elapsedMs(startedNs))

            keepAliveSafe = true
            val hashHex = toHex(digest.digest())
            if (request.knownHash.isNotEmpty() && hashHex == request.knownHash) {
              return@parallel SyncFetchResult(
                status = status.toDouble(),
                unchanged = true,
                cancelled = false,
                hash = hashHex,
                etag = responseEtag,
                body = "",
                durationMs = elapsedMs(startedNs),
              )
            }

            return@parallel SyncFetchResult(
              status = status.toDouble(),
              unchanged = false,
              cancelled = false,
              hash = hashHex,
              etag = responseEtag,
              body = String(bytes, Charsets.UTF_8),
              durationMs = elapsedMs(startedNs),
            )
          }

          val errRaw = connection.errorStream
          val errBytes = if (errRaw != null) {
            val errStream: InputStream = if (isGzip) GZIPInputStream(errRaw) else errRaw
            readBounded(errStream, active, deadlineNs, MAX_ERROR_BYTES)
              ?: return@parallel cancelledResult(request, elapsedMs(startedNs))
          } else {
            ByteArray(0)
          }
          keepAliveSafe = true

          return@parallel SyncFetchResult(
            status = status.toDouble(),
            unchanged = false,
            cancelled = false,
            hash = "",
            etag = responseEtag,
            body = String(errBytes, Charsets.UTF_8),
            durationMs = elapsedMs(startedNs),
          )
        }
        // Never reached, but Kotlin types a while loop as Unit, not as the lambda's result.
        @Suppress("UNREACHABLE_CODE")
        error("unreachable")
      } catch (e: Exception) {
        if (active.cancelled.get()) {
          return@parallel cancelledResult(request, elapsedMs(startedNs))
        }
        throw e
      } finally {
        active.releaseThread()
        activeRequests.remove(request.requestId, active)
        if (!keepAliveSafe) {
          val toClose = conn
          if (toClose != null) {
            try {
              toClose.disconnect()
            } catch (_: Throwable) {
              // Ignore socket teardown failures.
            }
          }
        }
      }
    }
  }

  override fun cancel(requestId: String) {
    val active = activeRequests.remove(requestId) ?: return
    abortActiveAsync(active)
  }

  override fun cancelGroup(group: String) {
    val matching = activeRequests.entries.filter { it.value.group == group }
    for ((id, active) in matching) {
      activeRequests.remove(id, active)
      abortActiveAsync(active)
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
          instanceFollowRedirects = false
          useCaches = false
          connectTimeout = 5_000
          readTimeout = 5_000
        }
        conn.responseCode
        // Close stream cleanly (do not call disconnect()) so the warmed socket stays in the keep-alive pool.
        drainAndCloseQuietly(conn)
      } catch (_: Throwable) {
        try {
          conn?.disconnect()
        } catch (_: Throwable) {
          // Best-effort warm-up only.
        }
      }
    }
  }

  private fun abortActiveAsync(active: ActiveRequest) {
    active.cancelled.set(true)
    active.interruptThread()
    val conn = active.conn
    if (conn != null) {
      teardownExecutor.execute {
        try {
          conn.disconnect()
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
    deadlineNs: Long,
    maxBytes: Int,
  ): ByteArray? {
    stream.use { input ->
      val out = ByteArrayOutputStream()
      val buf = ByteArray(16 * 1024)
      var total = 0
      while (true) {
        if (active.cancelled.get()) return null
        if (System.nanoTime() > deadlineNs) {
          throw IOException("HanzioSync request timed out while reading response body")
        }
        val n = input.read(buf)
        if (n < 0) break
        if (n > 0) {
          total += n
          if (total > maxBytes) {
            throw IOException("HanzioSync response exceeded maximum allowed size ($maxBytes bytes)")
          }
          digest.update(buf, 0, n)
          out.write(buf, 0, n)
        }
      }
      if (active.cancelled.get()) return null
      return out.toByteArray()
    }
  }

  private fun readBounded(
    stream: InputStream,
    active: ActiveRequest,
    deadlineNs: Long,
    maxBytes: Int,
  ): ByteArray? {
    stream.use { input ->
      val out = ByteArrayOutputStream()
      val buf = ByteArray(8 * 1024)
      var total = 0
      while (true) {
        if (active.cancelled.get()) return null
        if (System.nanoTime() > deadlineNs) {
          throw IOException("HanzioSync request timed out while reading error body")
        }
        val n = input.read(buf)
        if (n < 0) break
        if (n > 0) {
          val toWrite = minOf(n, maxBytes - total)
          if (toWrite > 0) {
            out.write(buf, 0, toWrite)
            total += toWrite
          }
          if (total >= maxBytes) break
        }
      }
      if (active.cancelled.get()) return null
      return out.toByteArray()
    }
  }

  private fun drainAndCloseQuietly(connection: HttpURLConnection) {
    try {
      connection.inputStream?.use { stream ->
        val buf = ByteArray(1024)
        var drained = 0
        while (drained < 4096) {
          val n = stream.read(buf)
          if (n <= 0) break
          drained += n
        }
      }
    } catch (_: Throwable) {
      try {
        connection.errorStream?.close()
      } catch (_: Throwable) {
        // Ignore close errors.
      }
    }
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

  private fun remainingTimeoutMs(deadlineNs: Long): Int {
    val remMs = (deadlineNs - System.nanoTime()) / 1_000_000L
    return remMs.coerceIn(0L, Int.MAX_VALUE.toLong()).toInt()
  }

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
    private const val MAX_2XX_BYTES = 16 * 1024 * 1024
    private const val MAX_ERROR_BYTES = 1 * 1024 * 1024
    private const val MAX_REDIRECTS = 5
    private const val MIN_TIMEOUT_MS = 500
    private const val MAX_TIMEOUT_MS = 300_000
    private val SENSITIVE_HEADERS = setOf("authorization", "cookie", "proxy-authorization")

    private val warmExecutor = Executors.newSingleThreadExecutor { runnable ->
      Thread(runnable, "hanzio-sync-warm").apply { isDaemon = true }
    }

    private val teardownExecutor = Executors.newCachedThreadPool { runnable ->
      Thread(runnable, "hanzio-sync-teardown").apply { isDaemon = true }
    }

    override fun constructor(): HybridHanzioSync = HybridHanzioSync()

    private fun normalizeMethod(raw: String): String {
      if (raw.isEmpty()) return "GET"
      val upper = raw.uppercase()
      if (upper != "GET" && upper != "POST") {
        throw IllegalArgumentException("HanzioSync only supports GET and POST methods, received '$raw'")
      }
      return upper
    }

    private fun clampTimeoutMs(raw: Double): Int {
      if (!raw.isFinite()) return 15_000
      return raw.toInt().coerceIn(MIN_TIMEOUT_MS, MAX_TIMEOUT_MS)
    }

    private fun isRedirect(status: Int): Boolean =
      status == 301 || status == 302 || status == 303 || status == 307 || status == 308

    private fun effectivePort(url: URL): Int =
      if (url.port != -1) url.port else if (url.protocol.equals("https", ignoreCase = true)) 443 else 80

    private fun isSameOrigin(a: URL, b: URL): Boolean =
      a.protocol.equals(b.protocol, ignoreCase = true) &&
        a.host.equals(b.host, ignoreCase = true) &&
        effectivePort(a) == effectivePort(b)

    private fun parseHeaders(headersJson: String): List<Pair<String, String>> {
      if (headersJson.isEmpty()) return emptyList()
      val obj = try {
        JSONObject(headersJson)
      } catch (_: Exception) {
        throw IllegalArgumentException("HanzioSync received malformed headersJson")
      }
      val out = ArrayList<Pair<String, String>>(obj.length())
      val keys = obj.keys()
      while (keys.hasNext()) {
        val key = keys.next()
        val raw = obj.opt(key)
        if (raw !is String) {
          throw IllegalArgumentException("HanzioSync header value for '$key' must be a string")
        }
        if (key.isEmpty() || containsControlChars(key) || containsControlChars(raw)) {
          throw IllegalArgumentException("HanzioSync rejected invalid header '$key'")
        }
        out.add(key to raw)
      }
      return out
    }

    private fun containsControlChars(value: String): Boolean =
      value.any { it == '\r' || it == '\n' || it == '\u0000' }
  }
}
