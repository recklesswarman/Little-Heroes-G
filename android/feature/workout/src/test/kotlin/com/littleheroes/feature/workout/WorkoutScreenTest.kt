package com.littleheroes.feature.workout

import android.graphics.Bitmap
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.littleheroes.core.data.Recorded
import com.littleheroes.core.data.WorkoutDay
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.testing.assertReachable
import java.io.File
import java.time.Duration
import java.time.LocalDate
import kotlinx.coroutines.flow.update
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val WIDE = "w1280dp-h800dp-land-mdpi"
private const val TALL = "w800dp-h1280dp-port-mdpi"

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = WIDE)
class WorkoutScreenTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val hero = FakeHeroServices()
    private val kid = hero.kid.apply { activities.answer = Recorded.Saved(coins = 50, sparks = 15, petXp = 60) }
    private val sound = QuietSound()
    private lateinit var model: WorkoutViewModel
    private val session get() = model.session
    private var isClosed = false

    private fun open() {
        compose.activityRule.scenario.onActivity {
            model = WorkoutViewModel(kid, loadMoves(LocalDate.of(2026, 1, 3)), sound)
            it.setContent { LittleHeroesTheme { WorkoutPages(model, "Juniper") { isClosed = true } } }
        }
        compose.waitForIdle()
    }

    private fun press(text: String) {
        compose.onNode(hasText(text) and hasClickAction()).performClick()
        compose.waitForIdle()
    }

    private fun shown(text: String) = compose.onNodeWithText(text).assertIsDisplayed()

    private fun seconds(count: Int) {
        compose.runOnUiThread { repeat(count) { session.tick() } }
        compose.waitForIdle()
    }

    private val recorded get() = hero.calls.filter { it.startsWith("record ") }

    private fun savePicture(name: String) {
        compose.assertReachable(name)
        // Pictures load on another thread.
        repeat(8) {
            Thread.sleep(60)
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(20))
            compose.waitForIdle()
        }
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        val bitmap = compose.onRoot().captureToImage().asAndroidBitmap()
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun everyPage(shape: String) {
        kid.workouts.today.update { it.copy(done = setOf("velociraptor_run", "stegosaurus_walks")) }
        open()
        shown("6 moves left to earn today")
        savePicture("start-$shape")
        press("One move")
        compose.onNodeWithContentDescription("Move 4, T-Rex Run").performClick()
        shown("Make short T-Rex arms. March and lift your knees up high.")
        savePicture("one-$shape")
        press("All 8 moves")
        press("Start at move 4")
        shown("Listen and watch")
        savePicture("listen-$shape")
        seconds(2)
        savePicture("count-$shape")
        seconds(3)
        shown("You are doing it!")
        savePicture("go-$shape")
        press("Pause")
        shown("Paused")
        press("Play")
        seconds(45)
        shown("Water break!")
        savePicture("water-$shape")
        press("I’m ready")
        press("Next move")
        press("I’m ready")
        press("Next move")
        press("I’m ready")
        seconds(5 + 25)
        shown("Switch sides!")
        savePicture("switch-$shape")
        press("Next move")
        press("I’m ready")
        press("Next move")
        shown("All 8 moves done!")
        compose.onNodeWithContentDescription("250 coins").assertIsDisplayed()
        shown("4 days of moving in a row")
        savePicture("trophy-$shape")
        assertEquals(listOf("trex_run", "compsognathus_prance", "brachiosaurus_stretch", "diplodocus", "spinosaurus_stretch"), recorded.map { it.substringAfterLast(' ') })
        assertEquals(1, hero.calls.count { it == "moved" })
        press("All done")
        assertTrue(isClosed)
    }

    @Test
    fun aMoveOrAllEightPickedElsewhereBeginRightAway() {
        open()
        compose.runOnUiThread { model.begin(WorkoutStart("stegosaurus_walks", 60)) }
        assertEquals(listOf<Any>(Stage.Ready, false, "stegosaurus_walks", 60), session.state.run { listOf(stage, isAll, model.moves[move].id, left) })
        compose.runOnUiThread { model.begin(WorkoutStart(null, 30)) }
        assertEquals(listOf<Any>(Stage.Ready, true, 0, 30), session.state.run { listOf(stage, isAll, move, left) })
    }

    @Test
    fun everyPageOnItsSide() = everyPage("wide")

    @Test
    @Config(qualifiers = TALL)
    fun everyPageUpright() = everyPage("tall")

    /** Every button is whole and in sight while the kid moves. Before that it is one page. */
    private fun fitsAPhone(shape: String) {
        open()
        savePicture("start-$shape")
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange)).assertCountEquals(1)
        compose.onNodeWithContentDescription("Move 8, Spinosaurus Stretch", substring = true).performScrollTo().assertIsDisplayed()
        savePicture("cards-$shape")
        val start = compose.onNode(hasText("Start") and hasClickAction())
        if (shape == "phone-side") start.performScrollTo()
        start.assertIsDisplayed().performClick()
        seconds(5)
        savePicture("go-$shape")
        for (words in listOf("Pause", "Start over", "Next move")) compose.onNode(hasText(words) and hasClickAction()).assertIsDisplayed()
        press("Next move")
        savePicture("water-$shape")
        repeat(7) {
            compose.onNode(hasText("I\u2019m ready") and hasClickAction()).performScrollTo().performClick()
            seconds(5)
            press("Next move")
        }
        shown("All 8 moves done!")
        savePicture("trophy-$shape")
        compose.onNodeWithText("All done").performScrollTo().assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = "w360dp-h792dp-port-mdpi")
    fun aPhoneShowsEveryButton() = fitsAPhone("phone")

    @Test
    @Config(qualifiers = "w792dp-h360dp-land-mdpi")
    fun aPhoneOnItsSideShowsEveryButton() = fitsAPhone("phone-side")

    @Test
    fun oneMoveAndThenAnother() {
        open()
        press("One move")
        compose.onNodeWithContentDescription("Move 2, Stegosaurus Walks").performClick()
        press("Short")
        press("Start")
        seconds(5 + 30)
        shown("You did it!")
        shown(model.moves[1].cheer.text!!)
        compose.onNodeWithContentDescription("50 coins").assertIsDisplayed()
        savePicture("done-wide")
        press("Pick another move")
        compose.onNodeWithContentDescription("Move 3, Pterodactyl Take Off").assertIsSelected()
    }

    @Test
    fun aPaidMoveIsForFun() {
        kid.workouts.today.value = WorkoutDay(done = setOf("velociraptor_run"), daysInARow = 1)
        open()
        press("One move")
        shown("You earned coins for this one today. It pays again tomorrow!")
        press("Start")
        seconds(5 + 45)
        shown("You did it!")
        shown("You earned coins for this one today. It pays again tomorrow!")
        assertEquals(emptyList<String>(), recorded)
    }

    @Test
    fun withoutAConnectionTheCoinsWait() {
        kid.online.value = false
        open()
        press("One move")
        press("Start")
        seconds(5 + 45)
        shown("Your coins are on their way. They come when the tablet is online again.")
        compose.onAllNodesWithText("+0").assertCountEquals(0)
    }

    @Test
    fun theLearningLevelPicksTheLengthUntilTheKidDoes() {
        open()
        shown("Middle is picked for you, Juniper.")
        kid.workouts.today.update { it.copy(level = "easy") }
        compose.waitForIdle()
        shown("Short is picked for you, Juniper.")
        press("Long")
        kid.workouts.today.update { it.copy(level = "medium") }
        compose.waitForIdle()
        assertEquals(Pace.Long, session.state.pace)
    }

    @Test
    fun musicAndVoiceTurnOff() {
        open()
        compose.onNodeWithContentDescription("Music is on").performClick()
        compose.onNodeWithContentDescription("Coach voice is on").performClick()
        assertFalse(sound.isMusicOn || sound.isVoiceOn)
    }

    @Test
    fun itPausesWhenTheAppIsLeft() {
        open()
        press("Start")
        seconds(6)
        compose.activityRule.scenario.moveToState(androidx.lifecycle.Lifecycle.State.STARTED)
        assertFalse(session.state.isRunning)
    }
}
