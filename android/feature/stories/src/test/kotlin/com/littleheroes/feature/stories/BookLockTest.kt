package com.littleheroes.feature.stories

import android.net.Uri
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.WebResourceRequest
import android.webkit.WebView
import androidx.core.net.toUri
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class BookLockTest {
    private val lock = BookLock("12-a-kite")
    private val page = "https://storyweaver.org.in/en/stories/12-a-kite"

    @Test
    fun onlyThisBookOpens() {
        listOf(page, "$page/", "$page?mode=read", "$page#2").forEach { assertTrue(it, lock.isThisBook(it.toUri())) }
        listOf(
            "https://storyweaver.org.in/", "https://storyweaver.org.in/en/stories/12-a-kite-2", "https://storyweaver.org.in/en/stories/13-b",
            "$page/../13-b", "http://storyweaver.org.in/en/stories/12-a-kite", "https://storyweaver.org.in.example.com/en/stories/12-a-kite",
            "https://storyweaver.org.in@example.com/en/stories/12-a-kite", "https://a@storyweaver.org.in/en/stories/12-a-kite",
            "https://storyweaver.org.in:8443/en/stories/12-a-kite", "https://example.com/en/stories/12-a-kite", "intent://storyweaver.org.in/en/stories/12-a-kite",
            "market://details?id=x", "javascript:alert(1)", "about:blank", "",
        ).forEach { assertFalse(it, lock.isThisBook(it.toUri())) }
    }

    @Test
    fun advertisersGetNothing() {
        listOf(
            "https://storyweaver.org.in/static/js/main.js", "https://static.storyweaver.org.in/a.jpg", "https://storage.googleapis.com/a.jpg",
            "https://fonts.gstatic.com/a.woff2", "data:image/png;base64,AA", "blob:https://storyweaver.org.in/1",
        ).forEach { assertTrue(it, lock.mayLoad(it.toUri())) }
        listOf(
            "https://www.google-analytics.com/g", "https://www.googletagmanager.com/gtm.js", "https://connect.facebook.net/x.js",
            "https://pagead2.googlesyndication.com/a", "https://notstoryweaver.org.in/a", "http://storyweaver.org.in/a.js", "file:///data/x", "content://x/y",
        ).forEach { assertFalse(it, lock.mayLoad(it.toUri())) }
    }

    private class Request(private val address: String, private val mainFrame: Boolean) : WebResourceRequest {
        override fun getUrl(): Uri = address.toUri()
        override fun isForMainFrame() = mainFrame
        override fun isRedirect() = false
        override fun hasGesture() = true
        override fun getMethod() = "GET"
        override fun getRequestHeaders() = emptyMap<String, String>()
    }

    /** A WebView that wraps its content gives its page no height. */
    @Test
    fun aBookKnowsHowHighItsPageIs() {
        val size = bookView(RuntimeEnvironment.getApplication()).layoutParams
        assertEquals(MATCH_PARENT to MATCH_PARENT, size.width to size.height)
    }

    @Test
    fun theWebViewStaysOnTheBook() {
        val view = WebView(RuntimeEnvironment.getApplication())
        val client = LockedToOneBook(lock, lock.address(readsAlong = false), {}, {})
        assertTrue(client.shouldOverrideUrlLoading(view, Request("https://storyweaver.org.in/en/donate", true)))
        assertFalse(client.shouldOverrideUrlLoading(view, Request("$page?mode=read", true)))
        // A redirect, or a page that isn't asked about first.
        assertEquals(403, client.shouldInterceptRequest(view, Request("https://storyweaver.org.in/en/donate", true))?.statusCode)
        assertEquals(403, client.shouldInterceptRequest(view, Request("https://www.facebook.com/tr", false))?.statusCode)
        assertNull(client.shouldInterceptRequest(view, Request("https://storyweaver.org.in/api/v1/stories", false)))
        // The website swaps pages without loading them.
        client.doUpdateVisitedHistory(view, "$page?mode=read", false)
        assertNull(shadowOf(view).lastLoadedUrl)
        client.doUpdateVisitedHistory(view, "https://storyweaver.org.in/en/search", false)
        assertEquals("$page?mode=read", shadowOf(view).lastLoadedUrl)
    }
}
