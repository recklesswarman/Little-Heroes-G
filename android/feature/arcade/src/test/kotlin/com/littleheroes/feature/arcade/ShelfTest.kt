package com.littleheroes.feature.arcade

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasStateDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.PlayLock
import kotlinx.coroutines.flow.update
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.LocalTime

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = FRAME_WIDE)
class ShelfTest : ArcadeTest() {
    @Test
    fun pickingAGameAndHowHard() {
        showEntry()
        compose.onNodeWithText("40 minutes of play left").assertIsDisplayed()
        press("Memory Match")
        compose.onNodeWithText("Turn over two cards.", substring = true).assertIsDisplayed()
        press("Hard")
        press("Play")
        assertEquals(listOf<String?>("memory_match/hard"), opened)
    }

    @Test
    fun theParentsLevelIsPickedFirst() {
        showEntry()
        press("Play")
        assertEquals(listOf<String?>("starlight_runner/medium"), opened)
    }

    @Test
    fun aDanceSaysWhatItPays() {
        showEntry("bedtime_wind_down")
        compose.onNodeWithContentDescription("10 gold points when a parent says yes").assertIsDisplayed()
        press("Start dancing")
        assertEquals(listOf<String?>("bedtime_wind_down/medium"), opened)
    }

    @Test
    fun dinoWorkoutOpensFromTheDancesEvenAtBedtime() {
        kid.playTime.playTime.update { it.copy(lock = PlayLock.Bedtime, bedtimeEnds = LocalTime.of(7, 0)) }
        showEntry("dance")
        press("Dino Workout")
        assertEquals(listOf<String?>("workout"), opened)
        assertTrue(arcadeEntry.fullScreen("workout"))
    }

    @Test
    fun atBedtimeEveryGameSleepsButDancesDoNot() {
        kid.playTime.playTime.update { it.copy(lock = PlayLock.Bedtime, bedtimeEnds = LocalTime.of(7, 0)) }
        showEntry()
        compose.onNodeWithText("The games are sleeping").assertIsDisplayed()
        compose.onAllNodes(hasStateDescription("asleep")).assertCountEquals(9)
        compose.onAllNodesWithText("Play").assertCountEquals(0)
        press("Color Dash")
        assertTrue(opened.isEmpty())
        press("Bedtime stretches")
        press("Start dancing")
        assertEquals(listOf<String?>("bedtime_wind_down/medium"), opened)
    }

    @Test
    fun aParentsOwnWordsAreShown() {
        kid.playTime.playTime.update { it.copy(lock = PlayLock.Paused, lockMessage = "Dinner first!") }
        showEntry()
        compose.onNodeWithText("Dinner first!").assertIsDisplayed()
    }

    @Test
    fun readsAGameAloud() {
        showEntry("germ_busters")
        press("Hear about Germ Busters")
        assertTrue(spoken.single().startsWith("Germ Busters. Germs pop up"))
    }

    @Test
    fun buttonsAreBigEnough() {
        showEntry()
        listOf("Games", "Dance", "Easy", "Play").forEach {
            compose.onNode(hasText(it) and hasClickAction()).assertHeightIsAtLeast(48.dp).assertWidthIsAtLeast(48.dp)
        }
        compose.onNodeWithContentDescription("Hear about Starlight Dino Runner").assertHeightIsAtLeast(48.dp).assertWidthIsAtLeast(48.dp)
    }

    @Test
    fun wordsFromOtherAreasOpenTheRightThing() {
        assertNull(Playing.of(null))
        assertNull(Playing.of("memory_match"))
        assertNull(Playing.of("chess/hard"))
        ArcadeGame.entries.forEach { game -> assertEquals(game, (Playing.of("${game.key}/easy") as Playing.Game).game) }
        assertEquals(ArcadeSide.Dance, choicesFor("dance").side)
        assertEquals(Choices(), choicesFor("chess"))
        assertTrue(arcadeEntry.fullScreen("memory_match/easy") && !arcadeEntry.fullScreen("memory_match"))
    }
}
