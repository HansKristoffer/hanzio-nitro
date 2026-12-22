internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import UIKit
internal import WebKit

/// Inline native `WKWebView` backed by NitroUI's `HybridViewSpec`.
/// Uses a `WeakScriptMessageHandler` to prevent retain cycles, injects
/// `window.ReactNativeWebView.postMessage`, supports two-way `postToPage` /
/// `runScript`, inline HTML, HTTP >= 400 error reporting, and WebKit process crash recovery.
final class HybridHanzioWebView: HybridHanzioWebViewSpec {
  typealias AllowedChildrenType = Never

  let view = WebHostView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var uri: String = ""
  var html: String = ""
  var baseUrl: String = ""
  var injectedScript: String = ""
  var scrollEnabled: Bool = true { didSet { view.scrollEnabled = scrollEnabled } }
  var nested: Bool = false { didSet { view.nested = nested } }
  var opensLinksExternally: Bool = false { didSet { view.opensLinksExternally = opensLinksExternally } }

  var onMessage: (any Callback<(String, String), Void>)? {
    didSet { view.onMessage = onMessage }
  }

  var onNavigationUrl: (any Callback<(String), Bool>)? {
    didSet { view.onNavigationUrl = onNavigationUrl }
  }

  var onLoadEnd: (any Callback<(String), Void>)? {
    didSet { view.onLoadEnd = onLoadEnd }
  }

  var onLoadError: (any Callback<(Double, String), Void>)? {
    didSet { view.onLoadError = onLoadError }
  }

  var onTerminate: (any Callback<(), Void>)? {
    didSet { view.onTerminate = onTerminate }
  }

  private var lastLoadedKey = ""

  func afterUpdate() throws {
    let key = "\(uri)|\(html)|\(baseUrl)"
    guard key != lastLoadedKey else { return }
    if !html.isEmpty {
      lastLoadedKey = key
      view.loadHtml(html, baseUrl: baseUrl, injectedScript: injectedScript)
    } else if !uri.isEmpty {
      lastLoadedKey = key
      view.loadUri(uri, injectedScript: injectedScript)
    }
  }

  func postToPage(json: String) throws {
    view.postToPage(json)
  }

  func runScript(source: String) throws {
    view.runScript(source)
  }
}

final class WebHostView: UIView, WKNavigationDelegate, WKUIDelegate {
  private static let handlerName = "hanzioWebView"
  private static let bridgeScript = """
    window.ReactNativeWebView = {
      postMessage: function(data) {
        window.webkit.messageHandlers.\(handlerName).postMessage(
          typeof data === 'string' ? data : JSON.stringify(data)
        );
      }
    };
    """

  var scrollEnabled = true { didSet { webView?.scrollView.isScrollEnabled = scrollEnabled } }
  var nested = false { didSet { applyScrollStyle() } }
  var opensLinksExternally = false
  var onMessage: (any Callback<(String, String), Void>)?
  var onNavigationUrl: (any Callback<(String), Bool>)?
  var onLoadEnd: (any Callback<(String), Void>)?
  var onLoadError: (any Callback<(Double, String), Void>)?
  var onTerminate: (any Callback<(), Void>)?

  private var webView: WKWebView?

  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = .clear
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  deinit {
    webView?.configuration.userContentController.removeScriptMessageHandler(forName: Self.handlerName)
    webView?.navigationDelegate = nil
    webView?.uiDelegate = nil
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    webView?.frame = bounds
  }

  func loadUri(_ uri: String, injectedScript: String) {
    guard let url = URL(string: uri) else { return }
    let wv = ensureWebView(injectedScript: injectedScript)
    wv.load(URLRequest(url: url))
  }

  func loadHtml(_ html: String, baseUrl: String, injectedScript: String) {
    let wv = ensureWebView(injectedScript: injectedScript)
    let base = baseUrl.isEmpty ? nil : URL(string: baseUrl)
    wv.loadHTMLString(html, baseURL: base)
  }

  /// Safely delivers JSON to the page via `window.postMessage`, escaping via `JSONSerialization`.
  func postToPage(_ json: String) {
    guard let webView,
          let literal = try? JSONSerialization.data(withJSONObject: [json], options: [.fragmentsAllowed]),
          let array = String(data: literal, encoding: .utf8)
    else { return }
    webView.evaluateJavaScript(
      "(function(){try{window.postMessage(JSON.parse(\(array)[0]),\"*\");}catch(e){}})();",
      completionHandler: nil
    )
  }

  func runScript(_ source: String) {
    webView?.evaluateJavaScript(source, completionHandler: nil)
  }

  private func ensureWebView(injectedScript: String) -> WKWebView {
    if let existing = webView { return existing }

    let config = WKWebViewConfiguration()
    config.allowsInlineMediaPlayback = true
    let controller = config.userContentController
    controller.add(WeakScriptMessageHandler(self), name: Self.handlerName)
    controller.addUserScript(
      WKUserScript(source: Self.bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
    )
    if !injectedScript.isEmpty {
      controller.addUserScript(
        WKUserScript(source: injectedScript, injectionTime: .atDocumentEnd, forMainFrameOnly: true)
      )
    }

    let wv = WKWebView(frame: bounds, configuration: config)
    wv.backgroundColor = .clear
    wv.isOpaque = false
    wv.scrollView.backgroundColor = .clear
    wv.scrollView.isScrollEnabled = scrollEnabled
    wv.allowsLinkPreview = false
    wv.navigationDelegate = self
    wv.uiDelegate = self
    addSubview(wv)
    self.webView = wv
    applyScrollStyle()
    return wv
  }

  private func applyScrollStyle() {
    guard let scrollView = webView?.scrollView else { return }
    scrollView.bounces = !nested
    scrollView.showsVerticalScrollIndicator = !nested
    scrollView.showsHorizontalScrollIndicator = !nested
    scrollView.contentInsetAdjustmentBehavior = nested ? .never : .automatic
  }

  fileprivate func received(_ message: WKScriptMessage) {
    // The handler exists in every frame, so an ad or embed could call it without our script.
    guard message.frameInfo.isMainFrame else { return }
    let origin = Self.serialize(message.frameInfo.securityOrigin)
    if let text = message.body as? String {
      onMessage?.callAndForget((text, origin))
    } else if let data = try? JSONSerialization.data(withJSONObject: message.body),
              let json = String(data: data, encoding: .utf8) {
      onMessage?.callAndForget((json, origin))
    }
  }

  /// The format of `location.origin`, where a page without an origin is `null`.
  private static func serialize(_ origin: WKSecurityOrigin) -> String {
    guard !origin.host.isEmpty else { return "null" }
    let port = origin.port == 0 ? "" : ":\(origin.port)"
    return "\(origin.protocol)://\(origin.host)\(port)"
  }

  private func openExternallyIfAllowed(_ url: URL?) {
    guard opensLinksExternally, let url,
          let scheme = url.scheme?.lowercased(),
          ["http", "https", "mailto", "tel"].contains(scheme)
    else { return }
    UIApplication.shared.open(url)
  }

  // MARK: - WKNavigationDelegate

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = navigationAction.request.url else {
      decisionHandler(.allow)
      return
    }
    if let callback = onNavigationUrl, let allow = try? callback.callSync(url.absoluteString) {
      decisionHandler(allow ? .allow : .cancel)
      if !allow && navigationAction.navigationType == .linkActivated {
        openExternallyIfAllowed(url)
      }
      return
    }
    decisionHandler(.allow)
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor response: WKNavigationResponse,
    decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
  ) {
    if response.isForMainFrame,
       let http = response.response as? HTTPURLResponse,
       http.statusCode >= 400 {
      onLoadError?.callAndForget((Double(http.statusCode), HTTPURLResponse.localizedString(forStatusCode: http.statusCode)))
    }
    decisionHandler(.allow)
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    onLoadEnd?.callAndForget(webView.url?.absoluteString ?? "")
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    report(error)
  }

  func webView(
    _ webView: WKWebView,
    didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: Error
  ) {
    report(error)
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    onTerminate?.callAndForget(())
  }

  private func report(_ error: Error) {
    let nsError = error as NSError
    if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled { return }
    if nsError.domain == "WebKitErrorDomain" && nsError.code == 102 { return }
    onLoadError?.callAndForget((0, error.localizedDescription))
  }

  // MARK: - WKUIDelegate

  func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for action: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if let url = action.request.url {
      if let callback = onNavigationUrl, let allow = try? callback.callSync(url.absoluteString), allow {
        webView.load(action.request)
      } else {
        openExternallyIfAllowed(url)
      }
    }
    return nil
  }
}

/// Prevents `WKUserContentController` from strongly retaining `WebHostView`.
private final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
  weak var target: WebHostView?

  init(_ target: WebHostView) {
    self.target = target
  }

  func userContentController(
    _ userContentController: WKUserContentController,
    didReceive message: WKScriptMessage
  ) {
    target?.received(message)
  }
}
