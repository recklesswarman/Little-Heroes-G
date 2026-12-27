package com.littleheroes.feature.stories

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.net.Uri
import android.webkit.CookieManager
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.net.toUri
import com.littleheroes.core.contract.PictureBook
import com.littleheroes.core.contract.PictureBooks
import java.io.ByteArrayInputStream

/** Keeps the web view on one book: no other pages, no other apps, and nothing from advertisers. */
internal class BookLock(private val slug: String) {
    /** Opens the book's own reader, not the page around it. */
    fun address(readsAlong: Boolean) = "${PictureBooks.address(slug)}?mode=${if (readsAlong) "readalong" else "read"}"

    /** The one page that may open. */
    fun isThisBook(url: Uri): Boolean =
        url.scheme == "https" && url.host == HOST && url.port == -1 && url.userInfo == null && url.path?.trimEnd('/') == "/en/stories/$slug"

    /** What that page may load: its own files, pictures and letters. */
    fun mayLoad(url: Uri): Boolean {
        if (url.scheme == "data" || url.scheme == "blob") return true
        val host = url.host ?: return false
        return url.scheme == "https" && (host == HOST || host.endsWith(".$HOST") || host in helpers)
    }

    companion object {
        private const val HOST = "storyweaver.org.in"
        private val helpers = setOf("storage.googleapis.com", "fonts.googleapis.com", "fonts.gstatic.com")
    }
}

/**
 * Hides StoryWeaver's menus and its notice, and everything behind the open book. If the website
 * changes its names, the page shows as it is, and [BookLock] still keeps the kid on it.
 */
private const val ONLY_THE_BOOK = """(function () {
  if (document.getElementById('little-heroes')) return;
  var style = document.createElement('style');
  style.id = 'little-heroes';
  style.textContent = '.pb-site-header, .pb-site-footer, .pb-site-footer-notice { display: none !important }' +
    ' .pb-modal-control-button__close--outside-wrapper { display: none !important }' +
    ' body:has(.pb-modal__container) { background: #09141e !important }' +
    ' .pb-app:has(.pb-modal__container) { visibility: hidden } .pb-modal__container { visibility: visible }';
  document.documentElement.appendChild(style);
})()"""

@SuppressLint("SetJavaScriptEnabled") // The reader is made of it. BookLock decides what runs.
internal fun WebView.openOnly(book: PictureBook, onFailed: () -> Unit, onOpened: () -> Unit) {
    val lock = BookLock(book.slug)
    settings.apply {
        javaScriptEnabled = true
        domStorageEnabled = true
        allowFileAccess = false
        allowContentAccess = false
        setGeolocationEnabled(false)
        setSupportMultipleWindows(false)
        javaScriptCanOpenWindowsAutomatically = false
        mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
    }
    CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
    // Holding a word or picture would offer to search or share it.
    isLongClickable = false
    setOnLongClickListener { true }
    webViewClient = LockedToOneBook(lock, lock.address(book.readsAlong), onFailed, onOpened)
    loadUrl(lock.address(book.readsAlong))
}

internal class LockedToOneBook(
    private val lock: BookLock,
    private val address: String,
    private val onFailed: () -> Unit,
    private val onOpened: () -> Unit,
) : WebViewClient() {
    private var failed = false

    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = !lock.isThisBook(request.url)

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
        val allowed = if (request.isForMainFrame) lock.isThisBook(request.url) else lock.mayLoad(request.url)
        return if (allowed) null else WebResourceResponse("text/plain", "utf-8", 403, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)))
    }

    /** The website changes pages without loading them, which only shows up here. */
    override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
        if (!lock.isThisBook(url.toUri())) view.loadUrl(address)
    }

    override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
        failed = false
    }

    override fun onPageCommitVisible(view: WebView, url: String) = view.evaluateJavascript(ONLY_THE_BOOK, null)

    override fun onPageFinished(view: WebView, url: String) {
        view.evaluateJavascript(ONLY_THE_BOOK, null)
        if (!failed) onOpened()
    }

    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
        if (request.isForMainFrame) fail()
    }

    override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, errorResponse: WebResourceResponse) {
        if (request.isForMainFrame) fail()
    }

    private fun fail() {
        failed = true
        onFailed()
    }
}
