internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import UIKit
internal import WebKit

/// Inline native `WKWebView` backed by NitroUI's `HybridViewSpec`.
/// Injects `window.ReactNativeWebView.postMessage` for web-to-native messaging
/// and forwards navigation decisions synchronously to JS.
final class HybridHanzioWebView: HybridHanzioWebViewSpec {
  typealias AllowedChildrenType = Never

  let view: WKWebView
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let bridgeDelegate: WebViewBridgeDelegate
  private var lastLoadedUri = ""
  private static let handlerName = "hanzioWebView"

  var uri: String = "" {
    didSet {
      guard !uri.isEmpty, uri != lastLoadedUri, let url = URL(string: uri) else { return }
      lastLoadedUri = uri
      view.load(URLRequest(url: url))
    }
  }

  var onMessage: (any Callback<(String), Void>)? {
    didSet { bridgeDelegate.onMessage = onMessage }
  }

  var onNavigationUrl: (any Callback<(String), Bool>)? {
    didSet { bridgeDelegate.onNavigationUrl = onNavigationUrl }
  }

  var onLoadEnd: (any Callback<(), Void>)? {
    didSet { bridgeDelegate.onLoadEnd = onLoadEnd }
  }

  var onLoadError: (any Callback<(String), Void>)? {
    didSet { bridgeDelegate.onLoadError = onLoadError }
  }

  override init() throws {
    let config = WKWebViewConfiguration()
    config.allowsInlineMediaPlayback = true

    let bridgeScript = WKUserScript(
      source: """
        window.ReactNativeWebView = {
          postMessage: function(data) {
            window.webkit.messageHandlers.\(Self.handlerName).postMessage(
              typeof data === 'string' ? data : JSON.stringify(data)
            );
          }
        };
      """,
      injectionTime: .atDocumentStart,
      forMainFrameOnly: false
    )
    config.userContentController.addUserScript(bridgeScript)

    let delegate = WebViewBridgeDelegate()
    config.userContentController.add(delegate, name: Self.handlerName)

    let webView = WKWebView(frame: .zero, configuration: config)
    webView.backgroundColor = .clear
    webView.isOpaque = false
    webView.navigationDelegate = delegate

    self.view = webView
    self.bridgeDelegate = delegate
    try super.init()
  }

  deinit {
    view.configuration.userContentController.removeScriptMessageHandler(forName: Self.handlerName)
    view.navigationDelegate = nil
  }
}

private final class WebViewBridgeDelegate: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
  var onMessage: (any Callback<(String), Void>)?
  var onNavigationUrl: (any Callback<(String), Bool>)?
  var onLoadEnd: (any Callback<(), Void>)?
  var onLoadError: (any Callback<(String), Void>)?

  func userContentController(
    _ userContentController: WKUserContentController,
    didReceive message: WKScriptMessage
  ) {
    if let text = message.body as? String {
      onMessage?.callAndForget(text)
    } else if let data = try? JSONSerialization.data(withJSONObject: message.body),
              let json = String(data: data, encoding: .utf8) {
      onMessage?.callAndForget(json)
    }
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let urlString = navigationAction.request.url?.absoluteString else {
      decisionHandler(.allow)
      return
    }
    if let callback = onNavigationUrl, let allow = try? callback.callSync(urlString) {
      decisionHandler(allow ? .allow : .cancel)
      return
    }
    decisionHandler(.allow)
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    onLoadEnd?.callAndForget(())
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    onLoadError?.callAndForget(error.localizedDescription)
  }

  func webView(
    _ webView: WKWebView,
    didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: Error
  ) {
    // Ignore intentional policy cancellations from onNavigationUrl returning false.
    let nsError = error as NSError
    if nsError.domain == "WebKitErrorDomain" && nsError.code == 102 { return }
    onLoadError?.callAndForget(error.localizedDescription)
  }
}
