package com.littleheroes.feature.learning.math

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.CookieManager
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.ByteArrayInputStream

/**
 * Shows one PhET game and nothing else. Its menu has links to the internet, so every request that
 * isn't for this game's own folder is answered with nothing, and the page can't go anywhere. It
 * gets no camera, microphone, files, place, downloads or windows.
 */
@SuppressLint("SetJavaScriptEnabled") // The games are JavaScript. Only PhET's own file is ever loaded.
internal fun simView(context: Context, sim: MathSim, onOpen: () -> Unit, onLost: () -> Unit): WebView = WebView(context).apply {
    // Without a size of its own, a WebView tells its page that it is 0 high, and the game may draw nothing.
    layoutParams = ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT)
    settings.apply {
        javaScriptEnabled = true
        domStorageEnabled = true // The games keep their sound button's choice here.
        allowFileAccess = false
        allowContentAccess = false
        javaScriptCanOpenWindowsAutomatically = false
        setSupportMultipleWindows(false)
        setGeolocationEnabled(false)
        mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        cacheMode = WebSettings.LOAD_DEFAULT
        setSupportZoom(false)
    }
    CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
    webViewClient = SimClient(sim, onOpen, onLost)
    webChromeClient = SilentChrome()
    setDownloadListener { _, _, _, _, _ -> }
    // No menu for copying, sharing or searching.
    isLongClickable = false
    setOnLongClickListener { true }
    isHapticFeedbackEnabled = false
}

/** Whether the game may load this. */
internal fun MathSim.owns(address: Uri): Boolean = when (address.scheme) {
    // Made by the game itself, in its own memory.
    "data", "blob" -> true
    "https" -> address.host == MathSim.HOST && (address.port == -1 || address.port == 443) &&
        address.normalizeScheme().path.orEmpty().let { it.startsWith(folder) && ".." !in it }
    else -> false
}

internal class SimClient(private val sim: MathSim, private val onOpen: () -> Unit, private val onLost: () -> Unit) : WebViewClient() {
    private var isLost = false

    /** Called for links and redirects, but not for what the app itself opens. */
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
        !(request.isForMainFrame && request.isRedirect && request.url.scheme == "https" && sim.owns(request.url))

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
        if (sim.owns(request.url)) null
        else WebResourceResponse("text/plain", "utf-8", 403, "Not here", emptyMap(), ByteArrayInputStream(ByteArray(0)))

    override fun onPageFinished(view: WebView, url: String) {
        if (!isLost) onOpen()
    }

    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) = lost(request)

    override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, errorResponse: WebResourceResponse) = lost(request)

    private fun lost(request: WebResourceRequest) {
        if (!request.isForMainFrame) return
        isLost = true
        onLost()
    }

    /** Without this the whole app closes when a small tablet runs out of memory. */
    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        isLost = true
        onLost()
        return true
    }
}

/** Says no to everything a page can ask a person. */
private class SilentChrome : WebChromeClient() {
    override fun onPermissionRequest(request: PermissionRequest) = request.deny()
    override fun onJsAlert(view: WebView, url: String, message: String, result: JsResult) = no(result)
    override fun onJsConfirm(view: WebView, url: String, message: String, result: JsResult) = no(result)
    override fun onJsPrompt(view: WebView, url: String, message: String, defaultValue: String?, result: JsPromptResult) = no(result)
    override fun onJsBeforeUnload(view: WebView, url: String, message: String, result: JsResult): Boolean {
        result.confirm()
        return true
    }

    private fun no(result: JsResult): Boolean {
        result.cancel()
        return true
    }
}
