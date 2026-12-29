package com.littleheroes.feature.rexchat

import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
class RexChatEntryTest {
    @Test
    fun `Rex's picture is one of the app's own files`() {
        // Only a path that starts with a slash is looked for inside the app.
        assertTrue(RexPicture, RexPicture.startsWith("/"))
        RuntimeEnvironment.getApplication().assets.open("web$RexPicture").close()
    }

    @Test
    fun `Rex's card keeps clear of both sides of the screen`() {
        val place = RexCardPlace(below = 60, edge = 16)
        fun left(buttonRight: Int, window: Int, card: Int) = place.calculatePosition(
            IntRect(buttonRight - 52, 100, buttonRight, 152), IntSize(window, 800), LayoutDirection.Ltr, IntSize(card, 200),
        )
        // A phone: the button stands left of the coins, so the card would start off the screen.
        assertEquals(IntOffset(16, 160), left(buttonRight = 230, window = 360, card = 328))
        assertEquals(IntOffset(16, 160), left(buttonRight = 358, window = 360, card = 328))
        // A tablet: the card ends under the button.
        assertEquals(IntOffset(672, 160), left(buttonRight = 1000, window = 1280, card = 328))
    }
}
