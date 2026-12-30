package com.littleheroes.feature.stories

import android.graphics.Bitmap
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.lifecycle.Lifecycle
import com.littleheroes.core.data.EveningStep
import com.littleheroes.core.data.Recorded
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidNavigator
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.testing.assertReachable
import java.io.File
import java.time.Duration
import java.util.TimeZone
import kotlin.math.abs
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = WIDE)
class TonightTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val zone = TimeZone.getDefault()

    @Before
    fun atHome() {
        startGraphics()
        TimeZone.setDefault(TimeZone.getTimeZone("America/New_York"))
    }

    @After
    fun backHome() = TimeZone.setDefault(zone)

    private val family = FakeHeroServices()
    private val book get() = family.kid.storybook
    private val opened = mutableListOf<KidPlace>()

    private val nav = object : KidNavigator {
        override fun open(place: KidPlace) {
            opened += place
        }
        override fun back() = Unit
        override fun isReady(area: KidArea) = true
        override fun openParents() = Unit
    }

    private val lullaby = object : Lullaby {
        val events = mutableListOf<String>()
        override suspend fun play(isQuiet: StateFlow<Boolean>) {
            events += "plays"
            try {
                awaitCancellation()
            } finally {
                events += "stops"
            }
        }
    }

    private fun show(place: KidPlace = KidPlace(KidArea.Stories)) {
        compose.activityRule.scenario.onActivity {
            it.setContent {
                LittleHeroesTheme {
                    CompositionLocalProvider(LocalLullaby provides lullaby) {
                        Surface(Modifier.fillMaxSize()) { storiesEntry.content(KidScope(family, family.kid.juniper, nav), place.detail) }
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun picture(name: String) {
        compose.assertReachable(name)
        repeat(8) {
            Thread.sleep(60)
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(60))
            compose.waitForIdle()
        }
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        val bitmap = compose.onRoot().captureToImage().asAndroidBitmap()
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun theStepsLeadToBed() {
        show()
        compose.onNodeWithText("Good evening, Juniper!").assertIsDisplayed()
        compose.onNodeWithText("Now find your pajamas.").assertIsDisplayed()
        compose.onNodeWithText("Brushed clean").assertIsDisplayed()
        picture("tonight-wide")
        compose.onNodeWithText("All cozy").performClick()
        compose.onNodeWithText("Time for our story.").assertIsDisplayed()
        assertEquals(listOf("record pajamas_tidy pajamas_tidy"), family.calls)
        compose.onNodeWithText("Pick a story").performClick()
        assertEquals(listOf(makePlace), opened)
    }

    @Test
    fun pajamasTheServerHasAlreadyAreFine() {
        family.kid.activities.answer = Recorded.Saved(alreadyPaid = true)
        show()
        compose.onNodeWithText("All cozy").performClick()
        compose.onNodeWithText("Time for our story.").assertIsDisplayed()
    }

    @Test
    fun aFunnyLookCanBeDrawnAgain() {
        val maker = family.kid.storyMaker
        show()
        compose.onNodeWithText("Draw me again").assertDoesNotExist()
        maker.lookNeedsAnother.value = true
        compose.waitForIdle()
        picture("look-wide")
        maker.looksWork = false
        compose.onNodeWithText("Draw me again").performClick()
        compose.onNodeWithText("The picture maker is busy. Try again in a minute.").assertIsDisplayed()
        maker.looksWork = true
        compose.onNodeWithText("Draw me again").performClick()
        compose.onNodeWithText("Draw me again").assertDoesNotExist()
        maker.lookNeedsAnother.value = true
        compose.waitForIdle()
        compose.onNodeWithText("Not now").performClick()
        compose.onNodeWithText("Draw me again").assertDoesNotExist()
        assertEquals(listOf("paintLookAgain", "paintLookAgain", "keepLook"), family.calls)
    }

    @Test
    fun brushingOpensTheEveningBattle() {
        book.evening.update { it.copy(teeth = EveningStep(isDone = false)) }
        show()
        compose.onNodeWithText("Let’s brush first.").assertIsDisplayed()
        compose.onNodeWithText("Start brushing").performClick()
        assertEquals(listOf(KidPlace(KidArea.Brushing, "bedtime_brush")), opened)
    }

    @Test
    fun tidyingThatWaitsForAParentDoesNotHoldUpTheStory() {
        book.evening.update { it.copy(pajamas = it.pajamas.copy(isHeld = true)) }
        show()
        compose.onNodeWithText("Your parent will look at your tidying first").assertIsDisplayed()
        compose.onNodeWithText("Time for our story.").assertIsDisplayed()
        compose.onNodeWithText("Pick a story").assertIsDisplayed()
    }

    @Test
    fun theLullabyPlaysUntilItIsStoppedOrTheKidLeaves() {
        show()
        compose.onNodeWithText("Lullaby").performClick()
        compose.onNodeWithText("Saved 6").performClick()
        compose.onNodeWithText("Lullaby on").assertIsDisplayed().performClick()
        compose.waitForIdle()
        assertEquals(listOf("plays", "stops"), lullaby.events)
        compose.onNodeWithText("Lullaby").performClick()
        compose.activityRule.scenario.moveToState(Lifecycle.State.STARTED)
        compose.waitForIdle()
        assertEquals(listOf("plays", "stops", "plays", "stops"), lullaby.events)
    }

    @Test
    fun theLullabyIsSoftAndGoesRoundWithoutAGap() {
        val sound = lullabySound()
        assertTrue(sound.maxOf { abs(it.toInt()) } in 3_000..14_000)
        // No click where the end meets the start, or anywhere else.
        assertTrue(sound.indices.maxOf { abs(sound[it] - sound[(it + 1) % sound.size]) } < 2_000)
    }

    @Test
    @Config(sdk = [36], qualifiers = TALL)
    fun itFitsUpright() {
        book.reader.update { it.copy(petName = "Stego", petPicture = "assets/pets/stego.webp") }
        show()
        compose.onNodeWithText("Pick a story").assertIsDisplayed()
        picture("tonight-tall")
    }

    @Test
    @Config(sdk = [36], qualifiers = "w1000dp-h700dp-land-mdpi")
    fun largeTextStillFits() {
        RuntimeEnvironment.setFontScale(1.6f)
        show()
        picture("tonight-large-text")
        compose.onNodeWithText("Pick a story").performScrollTo().assertIsDisplayed()
    }

    /** One page: it only moves up and down, and nothing scrolls inside it. */
    private fun assertOnePage() {
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.HorizontalScrollAxisRange)).assertCountEquals(0)
        val pages = compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange)).fetchSemanticsNodes().size
        assertTrue("$pages parts scroll", pages <= 1)
    }

    private fun onAPhone(shape: String) {
        show()
        compose.onNodeWithText("Good evening, Juniper!").assertIsDisplayed()
        assertOnePage()
        picture("tonight-$shape")
        compose.onNodeWithText("All cozy").performScrollTo().performClick()
        compose.onNodeWithText("Pick a story").performScrollTo().assertIsDisplayed()
    }

    @Test
    @Config(sdk = [36], qualifiers = "w360dp-h792dp-port-mdpi")
    fun aPhoneShowsOnePage() = onAPhone("phone")

    @Test
    @Config(sdk = [36], qualifiers = "w411dp-h914dp-port-mdpi")
    fun aLargerPhoneShowsOnePage() = onAPhone("large-phone")

    @Test
    @Config(sdk = [36], qualifiers = "w792dp-h360dp-land-mdpi")
    fun aPhoneOnItsSideShowsOnePage() = onAPhone("phone-side")
}
