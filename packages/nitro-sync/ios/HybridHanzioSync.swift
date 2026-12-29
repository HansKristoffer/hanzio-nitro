internal import CryptoKit
internal import Foundation
internal import NitroModules

final class HybridHanzioSync: HybridHanzioSyncSpec {
  private static let max2xxBytes = 16 * 1024 * 1024
  private static let maxErrorBytes = 1 * 1024 * 1024
  private static let maxRedirects = 5
  private static let minTimeoutMs = 500.0
  private static let maxTimeoutMs = 300_000.0
  private static let sensitiveHeaders: Set<String> = [
    "authorization",
    "cookie",
    "proxy-authorization",
  ]

  private final class ActiveRequest {
    let requestId: String
    let group: String
    let knownHash: String
    let knownEtag: String
    let startedAt: TimeInterval
    var task: URLSessionDataTask?
    var deadlineTimer: DispatchSourceTimer?
    var cancelled = false
    var timedOut = false
    var overflowed = false
    var redirectCount = 0
    var statusCode = 0
    var responseEtag = ""
    var bodyLimit = HybridHanzioSync.max2xxBytes
    var buffer = Data()
    var onComplete: ((Result<SyncFetchResult, Error>) -> Void)?

    init(request: SyncFetchRequest, startedAt: TimeInterval) {
      self.requestId = request.requestId
      self.group = request.group
      self.knownHash = request.knownHash
      self.knownEtag = request.knownEtag
      self.startedAt = startedAt
    }
  }

  // Standalone delegate with NO strong reference back to HybridHanzioSync (avoids retain cycles).
  private final class SyncSessionDelegate: NSObject, URLSessionDataDelegate, URLSessionTaskDelegate {
    let lock = NSLock()
    var byRequestId: [String: ActiveRequest] = [:]
    var byTaskId: [Int: ActiveRequest] = [:]

    func register(_ active: ActiveRequest) {
      lock.lock()
      byRequestId[active.requestId] = active
      lock.unlock()
    }

    func attach(task: URLSessionDataTask, to active: ActiveRequest) -> Bool {
      lock.lock()
      defer { lock.unlock() }
      if active.cancelled {
        byRequestId.removeValue(forKey: active.requestId)
        return false
      }
      active.task = task
      byTaskId[task.taskIdentifier] = active
      return true
    }

    func cancel(requestId: String) {
      lock.lock()
      let active = byRequestId.removeValue(forKey: requestId)
      active?.cancelled = true
      let task = active?.task
      let timer = active?.deadlineTimer
      active?.deadlineTimer = nil
      lock.unlock()
      timer?.cancel()
      task?.cancel()
    }

    func cancelGroup(_ group: String) {
      var tasks: [URLSessionDataTask] = []
      var timers: [DispatchSourceTimer] = []
      lock.lock()
      for (id, active) in byRequestId where active.group == group {
        active.cancelled = true
        if let task = active.task { tasks.append(task) }
        if let timer = active.deadlineTimer {
          timers.append(timer)
          active.deadlineTimer = nil
        }
        byRequestId.removeValue(forKey: id)
      }
      lock.unlock()
      for timer in timers { timer.cancel() }
      for task in tasks { task.cancel() }
    }

    func urlSession(
      _ session: URLSession,
      task: URLSessionTask,
      willPerformHTTPRedirection response: HTTPURLResponse,
      newRequest request: URLRequest,
      completionHandler: @escaping (URLRequest?) -> Void
    ) {
      lock.lock()
      let active = byTaskId[task.taskIdentifier]
      let nextCount = (active?.redirectCount ?? 0) + 1
      active?.redirectCount = nextCount
      lock.unlock()

      guard nextCount <= HybridHanzioSync.maxRedirects,
            let oldURL = task.currentRequest?.url,
            let newURL = request.url,
            let newScheme = newURL.scheme?.lowercased(),
            newScheme == "http" || newScheme == "https" else {
        completionHandler(nil)
        return
      }

      // Refuse HTTPS -> HTTP downgrade redirects.
      let oldScheme = oldURL.scheme?.lowercased() ?? ""
      if oldScheme == "https" && newScheme == "http" {
        task.cancel()
        completionHandler(nil)
        return
      }

      var redirected = request
      let sameOrigin =
        oldScheme == newScheme &&
        oldURL.host?.lowercased() == newURL.host?.lowercased() &&
        Self.effectivePort(oldURL) == Self.effectivePort(newURL)

      if !sameOrigin, let headers = redirected.allHTTPHeaderFields {
        for key in headers.keys where HybridHanzioSync.sensitiveHeaders.contains(key.lowercased()) {
          redirected.setValue(nil, forHTTPHeaderField: key)
        }
      }

      completionHandler(redirected)
    }

    func urlSession(
      _ session: URLSession,
      dataTask: URLSessionDataTask,
      didReceive response: URLResponse,
      completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
    ) {
      lock.lock()
      guard let active = byTaskId[dataTask.taskIdentifier] else {
        lock.unlock()
        completionHandler(.cancel)
        return
      }

      if let http = response as? HTTPURLResponse {
        active.statusCode = http.statusCode
        active.responseEtag = http.value(forHTTPHeaderField: "ETag") ?? ""
        active.bodyLimit =
          (200...299).contains(http.statusCode)
            ? HybridHanzioSync.max2xxBytes
            : HybridHanzioSync.maxErrorBytes
        let expected = response.expectedContentLength
        if expected > 0 && Int64(active.bodyLimit) < expected {
          active.overflowed = true
          lock.unlock()
          completionHandler(.cancel)
          return
        }
      }
      lock.unlock()
      completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
      lock.lock()
      guard let active = byTaskId[dataTask.taskIdentifier] else {
        lock.unlock()
        return
      }
      if active.buffer.count + data.count > active.bodyLimit {
        active.overflowed = true
        lock.unlock()
        dataTask.cancel()
        return
      }
      active.buffer.append(data)
      lock.unlock()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
      let finishedAt = ProcessInfo.processInfo.systemUptime
      lock.lock()
      guard let active = byTaskId.removeValue(forKey: task.taskIdentifier) else {
        lock.unlock()
        return
      }
      if byRequestId[active.requestId] === active {
        byRequestId.removeValue(forKey: active.requestId)
      }
      let timer = active.deadlineTimer
      active.deadlineTimer = nil
      let wasCancelled = active.cancelled
      let wasTimedOut = active.timedOut
      let wasOverflowed = active.overflowed
      let status = active.statusCode
      let responseEtag = active.responseEtag
      let payload = active.buffer
      active.buffer = Data()
      let completion = active.onComplete
      active.onComplete = nil
      lock.unlock()

      timer?.cancel()
      guard let completion else { return }

      let durationMs = max(0, (finishedAt - active.startedAt) * 1000.0)

      if wasTimedOut {
        completion(.failure(RuntimeError("HanzioSync request timed out")))
        return
      }
      if wasOverflowed {
        completion(.failure(RuntimeError("HanzioSync response exceeded maximum allowed size (\(active.bodyLimit) bytes)")))
        return
      }
      if wasCancelled {
        completion(.success(SyncFetchResult(
          status: 0,
          unchanged: false,
          cancelled: true,
          hash: active.knownHash,
          etag: active.knownEtag,
          body: "",
          durationMs: durationMs
        )))
        return
      }
      if let nsErr = error as NSError? {
        if nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled {
          completion(.success(SyncFetchResult(
            status: 0,
            unchanged: false,
            cancelled: true,
            hash: active.knownHash,
            etag: active.knownEtag,
            body: "",
            durationMs: durationMs
          )))
          return
        }
        completion(.failure(RuntimeError(nsErr.localizedDescription)))
        return
      }
      guard status > 0 else {
        completion(.failure(RuntimeError("Non-HTTP response")))
        return
      }

      if status == 304 {
        completion(.success(SyncFetchResult(
          status: 304,
          unchanged: true,
          cancelled: false,
          hash: active.knownHash,
          etag: responseEtag.isEmpty ? active.knownEtag : responseEtag,
          body: "",
          durationMs: durationMs
        )))
        return
      }

      if (200...299).contains(status) {
        let hashHex = Self.sha256Hex(payload)
        if !active.knownHash.isEmpty && hashHex == active.knownHash {
          completion(.success(SyncFetchResult(
            status: Double(status),
            unchanged: true,
            cancelled: false,
            hash: hashHex,
            etag: responseEtag,
            body: "",
            durationMs: durationMs
          )))
          return
        }
        let bodyText = String(decoding: payload, as: UTF8.self)
        completion(.success(SyncFetchResult(
          status: Double(status),
          unchanged: false,
          cancelled: false,
          hash: hashHex,
          etag: responseEtag,
          body: bodyText,
          durationMs: durationMs
        )))
        return
      }

      let errorBody = String(decoding: payload, as: UTF8.self)
      completion(.success(SyncFetchResult(
        status: Double(status),
        unchanged: false,
        cancelled: false,
        hash: "",
        etag: responseEtag,
        body: errorBody,
        durationMs: durationMs
      )))
    }

    private static func effectivePort(_ url: URL) -> Int {
      if let p = url.port { return p }
      return url.scheme?.lowercased() == "https" ? 443 : 80
    }

    private static func sha256Hex(_ data: Data) -> String {
      let digest = SHA256.hash(data: data)
      return digest.map { String(format: "%02x", $0) }.joined()
    }
  }

  private let delegate: SyncSessionDelegate
  private let session: URLSession
  private let deadlineQueue = DispatchQueue(label: "com.hanskristoffer.nitro.sync.deadline", qos: .utility)

  override init() throws {
    let delegate = SyncSessionDelegate()
    let cfg = URLSessionConfiguration.ephemeral
    cfg.urlCache = nil
    cfg.httpCookieStorage = nil
    cfg.httpShouldSetCookies = false
    cfg.urlCredentialStorage = nil
    cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
    cfg.httpMaximumConnectionsPerHost = 6
    cfg.waitsForConnectivity = false
    let delegateQueue = OperationQueue()
    delegateQueue.name = "com.hanskristoffer.nitro.sync.io"
    // URLSession needs a serial queue, or the chunks of a response can arrive out of order.
    delegateQueue.maxConcurrentOperationCount = 1
    delegateQueue.qualityOfService = .utility
    self.delegate = delegate
    self.session = URLSession(configuration: cfg, delegate: delegate, delegateQueue: delegateQueue)
    try super.init()
  }

  deinit {
    session.invalidateAndCancel()
  }

  func fetchIfChanged(request: SyncFetchRequest) throws -> any Promise<SyncFetchResult> {
    let startedAt = ProcessInfo.processInfo.systemUptime
    guard let url = URL(string: request.url),
          let scheme = url.scheme?.lowercased(),
          scheme == "http" || scheme == "https" else {
      throw RuntimeError("HanzioSync only supports http/https URLs: \(request.url)")
    }

    let method = try Self.normalizeMethod(request.method)
    let parsedHeaders = try Self.parseHeaders(request.headersJson)
    let timeoutMs = Self.clampTimeoutMs(request.timeoutMs)
    let requestBodyData: Data? = method == "POST" ? request.body.data(using: .utf8) : nil

    // Register synchronously BEFORE spawning async work so same-tick cancel()/cancelGroup() never races.
    let active = ActiveRequest(request: request, startedAt: startedAt)
    delegate.register(active)

    return .async { [session, delegate, deadlineQueue] in
      var urlRequest = URLRequest(url: url)
      urlRequest.httpMethod = method
      urlRequest.httpBody = requestBodyData
      urlRequest.cachePolicy = .reloadIgnoringLocalCacheData
      urlRequest.timeoutInterval = timeoutMs / 1000.0

      var hasIfNoneMatch = false
      for (key, value) in parsedHeaders {
        urlRequest.setValue(value, forHTTPHeaderField: key)
        if key.caseInsensitiveCompare("If-None-Match") == .orderedSame {
          hasIfNoneMatch = true
        }
      }
      if !hasIfNoneMatch && !request.knownEtag.isEmpty {
        urlRequest.setValue(request.knownEtag, forHTTPHeaderField: "If-None-Match")
      }

      return try await withCheckedThrowingContinuation { continuation in
        let task = session.dataTask(with: urlRequest)

        delegate.lock.lock()
        active.onComplete = { result in
          switch result {
          case .success(let value):
            continuation.resume(returning: value)
          case .failure(let error):
            continuation.resume(throwing: error)
          }
        }
        delegate.lock.unlock()

        guard delegate.attach(task: task, to: active) else {
          delegate.lock.lock()
          active.onComplete = nil
          delegate.lock.unlock()
          let durationMs = max(0, (ProcessInfo.processInfo.systemUptime - startedAt) * 1000.0)
          continuation.resume(returning: SyncFetchResult(
            status: 0,
            unchanged: false,
            cancelled: true,
            hash: request.knownHash,
            etag: request.knownEtag,
            body: "",
            durationMs: durationMs
          ))
          return
        }

        // End-to-end request + body deadline so stalled/trickle responses cannot hang forever.
        let timer = DispatchSource.makeTimerSource(queue: deadlineQueue)
        timer.schedule(deadline: .now() + .milliseconds(Int(timeoutMs)))
        timer.setEventHandler { [weak delegate] in
          guard let delegate else { return }
          delegate.lock.lock()
          active.timedOut = true
          active.deadlineTimer = nil
          let t = active.task
          delegate.lock.unlock()
          t?.cancel()
        }
        delegate.lock.lock()
        active.deadlineTimer = timer
        delegate.lock.unlock()
        timer.resume()

        task.resume()
      }
    }
  }

  func cancel(requestId: String) throws {
    delegate.cancel(requestId: requestId)
  }

  func cancelGroup(group: String) throws {
    delegate.cancelGroup(group)
  }

  func warmOrigin(origin: String) throws {
    guard let url = URL(string: origin),
          let scheme = url.scheme?.lowercased(),
          scheme == "http" || scheme == "https" else {
      return
    }
    var req = URLRequest(url: url)
    req.httpMethod = "HEAD"
    req.cachePolicy = .reloadIgnoringLocalCacheData
    req.timeoutInterval = 5
    session.dataTask(with: req).resume()
  }

  private static func normalizeMethod(_ raw: String) throws -> String {
    if raw.isEmpty { return "GET" }
    let upper = raw.uppercased()
    guard upper == "GET" || upper == "POST" else {
      throw RuntimeError("HanzioSync only supports GET and POST methods, received '\(raw)'")
    }
    return upper
  }

  private static func clampTimeoutMs(_ raw: Double) -> Double {
    guard raw.isFinite else { return 15_000.0 }
    return min(maxTimeoutMs, max(minTimeoutMs, raw))
  }

  private static func parseHeaders(_ headersJson: String) throws -> [(String, String)] {
    if headersJson.isEmpty { return [] }
    guard let data = headersJson.data(using: .utf8),
          let decoded = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      throw RuntimeError("HanzioSync received malformed headersJson")
    }
    var out: [(String, String)] = []
    out.reserveCapacity(decoded.count)
    for (key, rawVal) in decoded {
      guard let value = rawVal as? String else {
        throw RuntimeError("HanzioSync header value for '\(key)' must be a string")
      }
      if key.isEmpty || containsHeaderControlChars(key) || containsHeaderControlChars(value) {
        throw RuntimeError("HanzioSync rejected invalid header '\(key)'")
      }
      out.append((key, value))
    }
    return out
  }

  private static func containsHeaderControlChars(_ s: String) -> Bool {
    s.unicodeScalars.contains { $0 == "\r" || $0 == "\n" || $0 == "\0" }
  }
}
