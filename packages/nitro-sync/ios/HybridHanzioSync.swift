internal import CryptoKit
internal import Foundation
internal import NitroModules

final class HybridHanzioSync: HybridHanzioSyncSpec {
  private final class ActiveTask {
    let group: String
    var task: URLSessionDataTask?
    var cancelled = false

    init(group: String) {
      self.group = group
    }
  }

  private let lock = NSLock()
  private var activeTasks: [String: ActiveTask] = [:]

  private let session: URLSession = {
    let cfg = URLSessionConfiguration.default
    cfg.urlCache = nil
    cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
    cfg.httpMaximumConnectionsPerHost = 6
    cfg.waitsForConnectivity = false
    return URLSession(configuration: cfg)
  }()

  override init() throws {
    try super.init()
  }

  func fetchIfChanged(request: SyncFetchRequest) throws -> any Promise<SyncFetchResult> {
    .async { [self] in
      let startedAt = ProcessInfo.processInfo.systemUptime
      guard let url = URL(string: request.url),
            let scheme = url.scheme?.lowercased(),
            scheme == "http" || scheme == "https" else {
        throw RuntimeError("HanzioSync only supports http/https URLs: \(request.url)")
      }

      var urlRequest = URLRequest(url: url)
      urlRequest.httpMethod = "GET"
      urlRequest.cachePolicy = .reloadIgnoringLocalCacheData
      urlRequest.timeoutInterval = max(0.5, request.timeoutMs / 1000.0)

      var hasIfNoneMatch = false
      if !request.headersJson.isEmpty,
         let headerData = request.headersJson.data(using: .utf8),
         let decoded = try? JSONSerialization.jsonObject(with: headerData) as? [String: Any] {
        for (key, value) in decoded {
          if let strValue = value as? String {
            urlRequest.setValue(strValue, forHTTPHeaderField: key)
            if key.caseInsensitiveCompare("If-None-Match") == .orderedSame {
              hasIfNoneMatch = true
            }
          }
        }
      }

      if !hasIfNoneMatch && !request.knownEtag.isEmpty {
        urlRequest.setValue(request.knownEtag, forHTTPHeaderField: "If-None-Match")
      }

      let box = ActiveTask(group: request.group)
      self.lock.lock()
      self.activeTasks[request.requestId] = box
      self.lock.unlock()

      return try await withCheckedThrowingContinuation { continuation in
        let task = self.session.dataTask(with: urlRequest) { data, response, error in
          let durationMs = max(0, (ProcessInfo.processInfo.systemUptime - startedAt) * 1000.0)

          self.lock.lock()
          self.activeTasks.removeValue(forKey: request.requestId)
          let wasCancelled = box.cancelled
          self.lock.unlock()

          if wasCancelled {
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

          if let nsErr = error as NSError? {
            if nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled {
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
            continuation.resume(throwing: RuntimeError(nsErr.localizedDescription))
            return
          }

          guard let http = response as? HTTPURLResponse else {
            continuation.resume(throwing: RuntimeError("Non-HTTP response from \(request.url)"))
            return
          }

          let status = http.statusCode
          let responseEtag = http.value(forHTTPHeaderField: "ETag") ?? ""
          let payload = data ?? Data()

          if status == 304 {
            continuation.resume(returning: SyncFetchResult(
              status: 304,
              unchanged: true,
              cancelled: false,
              hash: request.knownHash,
              etag: responseEtag.isEmpty ? request.knownEtag : responseEtag,
              body: "",
              durationMs: durationMs
            ))
            return
          }

          if (200...299).contains(status) {
            let hashHex = Self.sha256Hex(payload)
            if !request.knownHash.isEmpty && hashHex == request.knownHash {
              continuation.resume(returning: SyncFetchResult(
                status: Double(status),
                unchanged: true,
                cancelled: false,
                hash: hashHex,
                etag: responseEtag,
                body: "",
                durationMs: durationMs
              ))
              return
            }

            let bodyText = String(decoding: payload, as: UTF8.self)
            continuation.resume(returning: SyncFetchResult(
              status: Double(status),
              unchanged: false,
              cancelled: false,
              hash: hashHex,
              etag: responseEtag,
              body: bodyText,
              durationMs: durationMs
            ))
            return
          }

          let errorBody = String(decoding: payload, as: UTF8.self)
          continuation.resume(returning: SyncFetchResult(
            status: Double(status),
            unchanged: false,
            cancelled: false,
            hash: "",
            etag: responseEtag,
            body: errorBody,
            durationMs: durationMs
          ))
        }

        self.lock.lock()
        let cancelledBeforeStart = box.cancelled
        box.task = task
        if cancelledBeforeStart {
          self.activeTasks.removeValue(forKey: request.requestId)
        }
        self.lock.unlock()

        if cancelledBeforeStart {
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

        task.resume()
      }
    }
  }

  func cancel(requestId: String) throws {
    lock.lock()
    let box = activeTasks.removeValue(forKey: requestId)
    box?.cancelled = true
    let task = box?.task
    lock.unlock()
    task?.cancel()
  }

  func cancelGroup(group: String) throws {
    var toCancel: [URLSessionDataTask] = []
    lock.lock()
    for (id, box) in activeTasks where box.group == group {
      box.cancelled = true
      if let task = box.task {
        toCancel.append(task)
      }
      activeTasks.removeValue(forKey: id)
    }
    lock.unlock()
    for task in toCancel {
      task.cancel()
    }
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
    session.dataTask(with: req) { _, _, _ in }.resume()
  }

  private static func sha256Hex(_ data: Data) -> String {
    let digest = SHA256.hash(data: data)
    return digest.map { String(format: "%02x", $0) }.joined()
  }
}
