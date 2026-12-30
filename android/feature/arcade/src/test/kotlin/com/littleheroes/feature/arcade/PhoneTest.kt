package com.littleheroes.feature.arcade

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.littleheroes.core.contract.LearningLevel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The arcade on a phone and a small tablet: one page on the phone, and every button whole and in sight. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = PHONE)
class PhoneTest : ArcadeTest() {
    private fun button(text: String) = compose.onNode((hasText(text) or hasContentDescription(text)) and hasClickAction())

    private fun assertOnePage() {
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.HorizontalScrollAxisRange)).assertCountEquals(0)
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange)).assertCountEquals(1)
    }

    private fun assertShelf(shape: String) {
        showEntry()
        savePicture("shelf-games-$shape")
        assertOnePage()
        compose.onNodeWithText("Echo Match").performScrollTo().performClick()
        idle()
        savePicture("shelf-picked-$shape")
        button("Play").assertIsDisplayed()
        button("Dance").performScrollTo().performClick()
        idle()
        savePicture("shelf-dance-$shape")
        assertOnePage()
        for (move in listOf("Stretch", "Spin", "High five")) button(move).performScrollTo().assertIsDisplayed()
        button("Stretch").performClick()
        assertTrue("stretch" in spoken.single())
        compose.onNodeWithText("Pet Disco").performScrollTo().performClick()
        idle()
        button("Start dancing").assertIsDisplayed().performClick()
        assertEquals(listOf<String?>("freestyle_disco/medium"), opened)
    }

    private fun assertButtons(vararg names: String) = names.forEach { button(it).assertIsDisplayed() }

    @Test
    fun theShelfIsOnePage() = assertShelf("phone")

    @Test
    @Config(qualifiers = "w411dp-h914dp-port-mdpi")
    fun theShelfIsOnePageOnALargerPhone() = assertShelf("large-phone")

    @Test
    @Config(qualifiers = PHONE_ON_ITS_SIDE)
    fun theShelfIsOnePageOnItsSide() = assertShelf("phone-side")

    @Test
    fun theCannonShowsBothArrows() {
        open(ArcadeGame.Cannon)
        assertButtons("Aim left", "Shoot", "Aim right")
    }

    @Test
    @Config(qualifiers = PHONE_ON_ITS_SIDE)
    fun theMazeShowsEveryArrowOnItsSide() {
        open(ArcadeGame.Maze)
        assertButtons("Up", "Left", "Right", "Down")
    }

    @Test
    @Config(qualifiers = PHONE_ON_ITS_SIDE)
    fun aDanceShowsTheWayOnOnItsSide() {
        val playing = Playing.Dancing(Dance.Bedtime, LearningLevel.Easy)
        showRound(newModel(playing), playing)
        assertButtons("Next move", "Bounce", "Twirl")
    }

    @Test
    @Config(qualifiers = SMALL)
    fun aSmallTabletShowsPlayAndStartWithoutScrolling() {
        showEntry(frame = smallFrame)
        savePicture("shelf-games-small-tablet")
        button("Play").assertIsDisplayed()
        button("Dance").performClick()
        idle()
        savePicture("shelf-dance-small-tablet")
        button("Start dancing").assertIsDisplayed()
        // The way to the last dance leaves the button where it is.
        compose.onNodeWithText("Pet Disco").performScrollTo().performClick()
        idle()
        button("Start dancing").assertIsDisplayed()
    }
}
