package com.margelo.nitro.hanzio.webview

import android.annotation.SuppressLint
import android.graphics.Color
import android.webkit.JavascriptInterface
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import com.margelo.nitro.core.Callback
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState

@SuppressLint("SetJavaScriptEnabled")
class HybridHanzioWebView private constructor(
  private val webView: WebView,
  override val nativeState: ViewState,
) : HybridHanzioWebViewSpec(), NativeView, ViewOperations by nativeState {
  private var lastLoadedUri = ""

  override var uri: String = ""
    set(value) {
      field = value
      if (value.isNotEmpty() && value != lastLoadedUri) {
        lastLoadedUri = value
        webView.loadUrl(value)
      }
    }

  override var onMessage: Callback<(data: String) -> Unit>? = null
  override var onNavigationUrl: Callback<(url: String) -> Boolean>? = null
  override var onLoadEnd: Callback<() -> Unit>? = null
  override var onLoadError: Callback<(message: String) -> Unit>? = null

  init {
    nativeState.bind(this)
    webView.setBackgroundColor(Color.TRANSPARENT)
    webView.settings.javaScriptEnabled = true
    webView.settings.domStorageEnabled = true
    webView.addJavascriptInterface(
      object {
        @JavascriptInterface
        fun postMessage(data: String) {
          onMessage?.callOnUI(data)
        }
      },
      "ReactNativeWebView",
    )
    webView.webViewClient = object : WebViewClient() {
      override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
        val url = request?.url?.toString() ?: return false
        val allow = onNavigationUrl?.callSync(url) ?: true
        return !allow
      }

      override fun onPageFinished(view: WebView?, url: String?) {
        onLoadEnd?.callOnUI()
      }

      override fun onReceivedError(
        view: WebView?,
        request: WebResourceRequest?,
        error: WebResourceError?,
      ) {
        if (request?.isForMainFrame == true) {
          onLoadError?.callOnUI(error?.description?.toString() ?: "WebView load error")
        }
      }
    }
  }

  companion object : HybridHanzioWebViewSpec.Companion {
    override fun constructor(): HybridHanzioWebView {
      val webView = WebView(AndroidHost.context)
      return HybridHanzioWebView(webView, ViewState(webView))
    }
  }
}
