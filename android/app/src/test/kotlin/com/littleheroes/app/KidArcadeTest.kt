package com.littleheroes.app

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import com.littleheroes.core.testing.assertReachable
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The arcade inside the kids' frame. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = TABLET, application = KidDeviceApplication::class)
class KidArcadeTest {
    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    private fun button(text: String) = compose.onNode(hasText(text) and hasClickAction())

    @Test
    fun aGameFillsTheScreenAndClosesToItsPlaceOnTheShelf() {
        button("Arcade").performClick()
        compose.onNodeWithText("40 minutes of play left").assertIsDisplayed()
        compose.onRoot().savePicture("kid-arcade")
        compose.assertReachable("kid-arcade")
        button("Memory Match").performClick()
        button("Play").performClick()
        compose.onNodeWithText("Turn over two cards.").assertIsDisplayed()
        compose.onAllNodes(hasText("Quests") and hasClickAction()).assertCountEquals(0)
        compose.onNodeWithContentDescription("Leave the game").performClick()
        compose.onNodeWithText("Can you find all the pet pairs?", substring = true).assertIsDisplayed()
        button("Quests").assertIsDisplayed()
    }
}
