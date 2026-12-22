package com.margelo.nitro.hanzio.webview

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callOnUI
import com.margelo.nitro.core.callSync
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState
import org.json.JSONArray

@SuppressLint("SetJavaScriptEnabled")
class HybridHanzioWebView private constructor(
  private val webView: WebView,
  override val nativeState: ViewState,
) : HybridHanzioWebViewSpec(), NativeView, ViewOperations by nativeState {
  private var lastLoadedKey = ""

  override var uri: String = ""
  override var html: String = ""
  override var baseUrl: String = ""
  override var injectedScript: String = ""
  override var scrollEnabled: Boolean = true
    set(value) {
      field = value
      webView.isVerticalScrollBarEnabled = value && !nested
      webView.isHorizontalScrollBarEnabled = value && !nested
    }
  override var nested: Boolean = false
    set(value) {
      field = value
      webView.isNestedScrollingEnabled = !value
      webView.isVerticalScrollBarEnabled = scrollEnabled && !value
      webView.isHorizontalScrollBarEnabled = scrollEnabled && !value
    }
  override var opensLinksExternally: Boolean = false

  override var onMessage: Callback<(data: String) -> Unit>? = null
  override var onNavigationUrl: Callback<(url: String) -> Boolean>? = null
  override var onLoadEnd: Callback<(url: String) -> Unit>? = null
  override var onLoadError: Callback<(statusCode: Double, message: String) -> Unit>? = null
  override var onTerminate: Callback<() -> Unit>? = null

  override fun afterUpdate() {
    val key = "$uri|$html|$baseUrl"
    if (key == lastLoadedKey) return
    if (html.isNotEmpty()) {
      lastLoadedKey = key
      webView.loadDataWithBaseURL(baseUrl.ifEmpty { null }, html, "text/html", "utf-8", null)
    } else if (uri.isNotEmpty()) {
      lastLoadedKey = key
      webView.loadUrl(uri)
    }
  }

  override fun postToPage(json: String) {
    val escaped = JSONArray(listOf(json)).toString()
    webView.post {
      webView.evaluateJavascript(
        "(function(){try{window.postMessage(JSON.parse($escaped[0]),\"*\");}catch(e){}})();",
        null,
      )
    }
  }

  override fun runScript(source: String) {
    webView.post {
      webView.evaluateJavascript(source, null)
    }
  }

  init {
    nativeState.bind(this)
    webView.setBackgroundColor(Color.TRANSPARENT)
    webView.settings.javaScriptEnabled = true
    webView.settings.domStorageEnabled = true
    webView.addJavascriptInterface(
      object {
        @JavascriptInterface
        fun postMessage(data: String) {
          // Android calls this on a background thread, and callOnUI calls straight into JS.
          webView.post { onMessage?.callOnUI(data) }
        }
      },
      "ReactNativeWebView",
    )
    webView.webViewClient = object : WebViewClient() {
      override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
        val url = request?.url?.toString() ?: return false
        val allow = onNavigationUrl?.callSync(url) ?: true
        if (!allow && opensLinksExternally && (url.startsWith("http://") || url.startsWith("https://"))) {
          try {
            AndroidHost.context.startActivity(
              Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            )
          } catch (_: Throwable) {}
        }
        return !allow
      }

      override fun onPageFinished(view: WebView?, url: String?) {
        if (injectedScript.isNotEmpty()) {
          webView.evaluateJavascript(injectedScript, null)
        }
        onLoadEnd?.callOnUI(url ?: "")
      }

      override fun onReceivedHttpError(
        view: WebView?,
        request: WebResourceRequest?,
        errorResponse: WebResourceResponse?,
      ) {
        if (request?.isForMainFrame == true && errorResponse != null && errorResponse.statusCode >= 400) {
          onLoadError?.callOnUI(errorResponse.statusCode.toDouble(), errorResponse.reasonPhrase ?: "HTTP error")
        }
      }

      override fun onReceivedError(
        view: WebView?,
        request: WebResourceRequest?,
        error: WebResourceError?,
      ) {
        if (request?.isForMainFrame == true) {
          onLoadError?.callOnUI(0.0, error?.description?.toString() ?: "WebView load error")
        }
      }

      override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
        onTerminate?.callOnUI()
        return true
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
