package com.littleheroes.feature.arcade

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.data.PlayLock
import com.littleheroes.core.data.Reason
import com.littleheroes.feature.arcade.game.BerryGame
import com.littleheroes.feature.arcade.game.GameCue
import com.littleheroes.feature.arcade.game.ColorGame
import com.littleheroes.feature.arcade.game.GermGame
import com.littleheroes.feature.arcade.game.MazeGame
import com.littleheroes.feature.arcade.game.MemoryGame
import com.littleheroes.feature.arcade.game.RunnerGame
import kotlinx.coroutines.flow.update
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.math.abs

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = WIDE)
class RoundTest : ArcadeTest() {
    private val RoundViewModel.big get() = (round as Round.Big).game
    private val RoundViewModel.quick get() = (round as Round.Quick).game
    private fun lock(why: PlayLock?) {
        kid.playTime.playTime.update { it.copy(lock = why) }
        idle()
    }

    private fun RoundViewModel.solveMemory() = (quick as MemoryGame).let { game ->
        game.cards.indices.groupBy { game.cards[it] }.values.flatten().forEach(game::turn)
        step(FRAME)
        idle()
    }

    /** Taps germs until there are enough points. */
    private fun RoundViewModel.score(points: Int) {
        val game = big as GermGame
        begin()
        while (game.score < points) {
            step(FRAME)
            (0 until GermGame.TEETH).firstOrNull(game::canTap)?.let(game::tap)
        }
        step(FRAME)
        idle()
    }

    @Test
    fun aBigGameWaitsForTheFirstTap() {
        val model = open(ArcadeGame.Runner)
        val game = model.big as RunnerGame
        model.play(1f)
        assertEquals(0f, game.distance)
        press("Jump")
        assertFalse(game.onGround)
        model.play(1f)
        assertTrue(game.distance > 0f)
        compose.onAllNodesWithText("Tap Jump to start", substring = true).assertCountEquals(0)
    }

    @Test
    fun leavingABigGamePaysThePointsFirst() {
        val model = open(ArcadeGame.Germs)
        model.score(100)
        press("Leave the game")
        assertTrue(services.calls.single().startsWith("finishBigGame germ_busters 1"))
        compose.onNodeWithText("Round done!").assertIsDisplayed()
        assertTrue(opened.isEmpty())
        press("Back to games")
        assertEquals(listOf<String?>("closed"), opened)
    }

    @Test
    fun aNewBestIsCheeredAndPlayingAgainStartsOver() {
        val model = open(ArcadeGame.Germs)
        model.score(330)
        model.stop()
        idle()
        compose.onNodeWithText("New best score!").assertIsDisplayed()
        press("Play again")
        assertEquals(0, model.big.score)
        assertTrue(model.phase is Phase.On && !model.started)
    }

    @Test
    fun leavingWithoutPointsJustCloses() {
        open(ArcadeGame.Maze)
        press("Leave the game")
        assertEquals(listOf<String?>("closed"), opened)
        assertTrue(services.calls.isEmpty())
    }

    @Test
    fun aQuickGamePaysWhenItIsWon() {
        val model = open(ArcadeGame.Memory)
        model.solveMemory()
        assertEquals(listOf("finishQuickGame memory_match 25 25"), services.calls)
        compose.onNodeWithText("You did it!").assertIsDisplayed()
        compose.onNodeWithContentDescription("25 coins").assertIsDisplayed()
    }

    @Test
    fun aRefusedPaymentCanBeTriedAgain() {
        val model = open(ArcadeGame.Memory)
        services.failWith = Reason.Refused
        model.solveMemory()
        compose.onNodeWithText("Your coins aren't here yet").assertIsDisplayed()
        services.failWith = null
        press("Try again")
        compose.onNodeWithText("You did it!").assertIsDisplayed()
    }

    @Test
    fun withoutInternetTheCoinsAreOnTheirWay() {
        kid.online.value = false
        open(ArcadeGame.Memory).solveMemory()
        compose.onNodeWithText("Your coins are on their way", substring = true).assertIsDisplayed()
        compose.onAllNodesWithContentDescription("0 coins").assertCountEquals(0)
    }

    @Test
    fun whenTodaysCoinsAreGoneItSaysSo() {
        kid.playTime.playTime.update { it.copy(gameCoinsLeft = 0) }
        open(ArcadeGame.Memory).solveMemory()
        compose.onNodeWithText("That is all of today's game coins", substring = true).assertIsDisplayed()
    }

    @Test
    fun eachConfettiPaysFiveUntilTodaysCoinsAreGone() {
        kid.playTime.playTime.update { it.copy(gameCoinsLeft = 8) }
        open(ArcadeGame.Disco)
        press("Confetti +5 coins")
        press("Confetti +3 coins")
        press("Confetti")
        assertEquals(listOf("finishQuickGame disco_confetti 5 0", "finishQuickGame disco_confetti 3 0"), services.calls.filter { "confetti" in it })
        assertEquals(0L, kid.playTime.playTime.value.gameCoinsLeft)
    }

    @Test
    fun confettiThatCouldNotBePaidLeavesTheRoundAlone() {
        val model = open(ArcadeGame.Disco)
        services.failWith = Reason.Refused
        press("Confetti +5 coins")
        assertTrue(model.phase is Phase.On)
    }

    @Test
    fun aLockPaysABigGameForItsPointsOnce() {
        val model = open(ArcadeGame.Germs)
        model.score(100)
        val points = model.score
        lock(PlayLock.Bedtime)
        compose.onNodeWithText("You keep the ${5 + points / 50} coins from this round!").assertIsDisplayed()
        savePicture("round-lock-kept")
        lock(null)
        lock(PlayLock.DailyLimit)
        assertEquals(listOf("finishBigGame germ_busters $points"), services.calls)
        press("Back to the arcade")
        assertEquals(listOf<String?>("closed"), opened)
        assertEquals(1, services.calls.size)
    }

    @Test
    fun aLockAlsoPaysAGameThatIsPaused() {
        val model = open(ArcadeGame.Germs)
        model.score(50)
        model.pause()
        lock(PlayLock.Paused)
        assertTrue((model.phase as Phase.Locked).kept.coins >= 5)
    }

    @Test
    fun quickGamesKeepTheCoinsTheyCounted() {
        val berries = open(ArcadeGame.Berry)
        repeat(4) { (berries.quick as BerryGame).pop(0) }
        lock(PlayLock.DailyLimit)
        lock(null)
        val colors = open(ArcadeGame.Color)
        repeat(2) { (colors.quick as ColorGame).let { it.tap(it.wanted) } }
        lock(PlayLock.DailyLimit)
        lock(null)
        val memory = open(ArcadeGame.Memory)
        (memory.quick as MemoryGame).turn(0)
        lock(PlayLock.DailyLimit)
        assertTrue(memory.phase is Phase.Locked)
        assertEquals(listOf("finishQuickGame treat_catcher 20 0", "finishQuickGame color_dash 10 0"), services.calls)
    }

    @Test
    fun aCutRoundThatCouldNotBePaidCanTryAgain() {
        val model = open(ArcadeGame.Germs)
        model.score(50)
        services.failWith = Reason.Refused
        lock(PlayLock.Bedtime)
        services.failWith = null
        press("Try again")
        assertTrue((model.phase as Phase.Locked).kept.coins >= 5)
    }

    @Test
    fun withoutInternetTheCutRoundIsOnItsWay() {
        kid.online.value = false
        open(ArcadeGame.Germs).score(50)
        lock(PlayLock.Bedtime)
        compose.onNodeWithText("Your coins from this round are on their way.").assertIsDisplayed()
    }

    @Test
    fun everyGameClosesWhenPlayIsLocked() {
        ArcadeGame.entries.forEach { game ->
            lock(null)
            val model = newModel(game)
            assertTrue(model.phase is Phase.On)
            lock(if (game.isBig) PlayLock.Bedtime else PlayLock.DailyLimit)
            assertTrue("$game", model.phase is Phase.Locked)
        }
    }

    @Test
    fun aLockedGameSaysWhyAndGoesBack() {
        open(ArcadeGame.Berry)
        lock(PlayLock.Bedtime)
        compose.onNodeWithText("The games are sleeping").assertIsDisplayed()
        press("Back to the arcade")
        assertEquals(listOf<String?>("closed"), opened)
    }

    @Test
    fun aDanceStaysOpenAtBedtime() {
        val playing = Playing.Dancing(Dance.Bedtime, LearningLevel.Easy)
        val model = newModel(playing)
        showRound(model, playing)
        lock(PlayLock.Bedtime)
        assertTrue(model.phase is Phase.On)
        assertTrue(spoken.first().contains(". "))
        repeat(4) { (model.round as Round.Moves).dance.next() }
        model.step(FRAME)
        idle()
        assertEquals(listOf("finishDance bedtime_wind_down"), services.calls)
        compose.onNodeWithText("10 points when a parent says yes").assertIsDisplayed()
    }

    @Test
    fun onlyBigGamesUsePlayMinutes() {
        val maze = newModel(ArcadeGame.Maze)
        maze.play(61f)
        assertTrue("looking isn't playing", services.calls.isEmpty())
        maze.begin()
        maze.play(61f)
        assertEquals(listOf("played 1"), services.calls)
        val berries = newModel(ArcadeGame.Berry, LearningLevel.Easy)
        (berries.quick as BerryGame).pop(0)
        berries.play(29f)
        assertEquals(listOf("played 1"), services.calls)
    }

    @Test
    fun pausingStopsTheClock() {
        val model = open(ArcadeGame.Berry)
        (model.quick as BerryGame).pop(0)
        press("Pause")
        compose.onNodeWithText("Paused").assertIsDisplayed()
        model.step(5f)
        assertEquals(20, (model.quick as BerryGame).clock.seconds)
        press("Keep playing")
        model.play(1.5f)
        assertEquals(19, (model.quick as BerryGame).clock.seconds)
    }

    @Test
    fun theLevelCanChangeDuringAGame() {
        val model = open(ArcadeGame.Maze)
        val before = (model.big as MazeGame).columns
        press("Change level, now Medium")
        assertEquals(LearningLevel.Hard, model.level)
        assertTrue((model.big as MazeGame).columns > before)
    }

    @Test
    fun soundOffAlsoStopsTheVoice() {
        val game = open(ArcadeGame.Color).quick as ColorGame
        assertEquals(1, spoken.size)
        press("Turn sound off")
        compose.onNodeWithContentDescription("Turn sound on").assertIsDisplayed()
        press(compose.activity.getString(game.wanted.paint.word))
        assertEquals(2, game.round)
        assertEquals(1, spoken.size)
    }

    @Test
    fun arrowsAreBigEnoughAndSayWhatTheyDo() {
        open(ArcadeGame.Maze)
        listOf("Up", "Down", "Left", "Right", "Pause", "Leave the game", "Turn sound off").forEach {
            compose.onNodeWithContentDescription(it).assertHeightIsAtLeast(48.dp).assertWidthIsAtLeast(48.dp)
        }
        compose.onNodeWithContentDescription("You are in row 1 of", substring = true).assertIsDisplayed()
    }

    @Test
    fun soundsStartAndEndQuietlySoTheyDoNotClick() {
        (GameCue.entries.map(Tones::of) + Tones.music(DISCO_BEAT)).forEach {
            assertTrue(it.size > 400)
            assertEquals(0, it.first().toInt())
            assertTrue(abs(it.last().toInt()) < 1500)
        }
    }
}
