package com.littleheroes.feature.brushing

import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class SongVideoTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private object Quiet : SongEvents {
        override fun loads() = Unit
        override fun plays(on: Boolean) = Unit
        override fun failed() = Unit
        override fun ended(): String? = null
    }

    private fun webView(view: View): WebView? = when (view) {
        is WebView -> view
        is ViewGroup -> (0 until view.childCount).firstNotNullOfOrNull { webView(view.getChildAt(it)) }
        else -> null
    }

    /** A WebView that wraps its content gives its page no height, and the song's picture stays black. */
    @Test
    fun `the page of a song knows how high it is`() {
        compose.setContent { SongVideo("aaaaaaaaaaa", isWanted = true, volume = 100, Quiet, Modifier.size(160.dp, 90.dp)) }
        val size = compose.runOnIdle { webView(compose.activity.window.decorView)!!.layoutParams }
        assertEquals(MATCH_PARENT to MATCH_PARENT, size.width to size.height)
    }
}
