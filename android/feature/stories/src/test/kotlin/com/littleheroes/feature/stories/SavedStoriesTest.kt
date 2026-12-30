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
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.lifecycle.Lifecycle
import com.littleheroes.core.contract.StoryVoice
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidNavigator
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.testing.assertReachable
import com.littleheroes.core.voice.NoVoiceException
import com.littleheroes.core.voice.StorySpeaker
import java.io.File
import java.time.Duration
import java.util.TimeZone
import kotlinx.coroutines.awaitCancellation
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
class SavedStoriesTest {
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

    /** Keeps reading until it is stopped. */
    private val speaker = object : StorySpeaker {
        val events = mutableListOf<String>()
        var broken = false
        override suspend fun read(text: String, voice: StoryVoice) {
            events += "reads ${text.take(12)}"
            if (broken) throw NoVoiceException()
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
                    CompositionLocalProvider(LocalStorySpeaker provides speaker) {
                        Surface(Modifier.fillMaxSize()) { storiesEntry.content(KidScope(family, family.kid.juniper, nav), place.detail) }
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun showShelf() {
        show()
        compose.onNodeWithText("Saved ${book.saved.value.size}").performClick()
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

    private fun press(label: String) = compose.onNodeWithContentDescription(label).performClick()

    @Test
    fun theShelfShowsEveryStoryAndTheFavorites() {
        showShelf()
        compose.onNodeWithText("The Sleepy Lighthouse").assertIsDisplayed()
        compose.onNodeWithText("Dec 25").assertIsDisplayed()
        picture("saved-wide")
        press("Take The Long Nap off my favorites")
        compose.onNodeWithContentDescription("Make The Long Nap a favorite").assertIsOff()
        assertEquals(listOf("setFavorite story_3 false"), family.calls)
        compose.onNodeWithText("Favorites 1").performClick()
        compose.onNodeWithText("The Long Nap").assertDoesNotExist()
        press("Read The Sleepy Lighthouse")
        compose.onNodeWithText("Picture books").performClick()
        assertEquals(listOf(storyPlace("story_1"), booksPlace), opened)
    }

    @Test
    fun anEmptyShelfSaysWhatComesHere() {
        book.saved.value = emptyList()
        showShelf()
        compose.onNodeWithText("Every bedtime story you hear is kept here.").assertIsDisplayed()
        compose.onNodeWithText("Favorites 0").performClick()
        compose.onNodeWithText("Tap the star on a story you love.").assertIsDisplayed()
    }

    @Test
    fun aStoryIsReadChapterByChapter() {
        show(storyPlace("story_1"))
        compose.onNodeWithText("Chapter 1 of 4").assertIsDisplayed()
        compose.onNodeWithContentDescription("Chapter before").assertIsNotEnabled()
        press("Next chapter")
        compose.onNodeWithText("Chapter 2 of 4").assertIsDisplayed()
        compose.onNodeWithText("You chose: “Sing the moon song”").assertExists()
        picture("again-wide")
        compose.onNodeWithText("Rex reads it").performClick()
        compose.onNodeWithText("Stop reading").assertIsDisplayed()
        press("Next chapter")
        compose.onNodeWithText("Rex reads it").assertIsDisplayed()
        assertEquals(listOf("reads Juniper humm", "stops"), speaker.events)
        press("Next chapter")
        compose.onNodeWithText("One last slow breath").assertExists()
        compose.onNodeWithContentDescription("Next chapter").assertIsNotEnabled()
    }

    @Test
    fun readingStopsWhenTheKidLeavesTheApp() {
        show(storyPlace("story_1"))
        compose.onNodeWithText("Rex reads it").performClick()
        compose.waitForIdle()
        compose.activityRule.scenario.moveToState(Lifecycle.State.STARTED)
        compose.waitForIdle()
        assertEquals("stops", speaker.events.last())
    }

    @Test
    fun aTabletWithoutAVoiceSaysSo() {
        speaker.broken = true
        show(storyPlace("story_1"))
        compose.onNodeWithText("Rex reads it").performClick()
        compose.onNodeWithText("No voice works right now. Ask a grown-up to read this one.").assertIsDisplayed()
        compose.onNodeWithText("Rex reads it").assertIsDisplayed()
    }

    @Test
    fun aStoryThatIsGoneSaysSo() {
        show(storyPlace("nope"))
        compose.onNodeWithText("This story isn’t here any more").assertIsDisplayed()
        assertTrue(storiesEntry.fullScreen(storyPlace("nope").detail))
    }

    @Test
    @Config(sdk = [36], qualifiers = TALL)
    fun itFitsUpright() {
        showShelf()
        picture("saved-tall")
        show(storyPlace("story_1"))
        press("Next chapter")
        picture("again-tall")
    }

    @Test
    @Config(sdk = [36], qualifiers = "w1000dp-h700dp-land-mdpi")
    fun largeTextStillFits() {
        RuntimeEnvironment.setFontScale(1.6f)
        show(storyPlace("story_1"))
        press("Next chapter")
        compose.onNodeWithText("You chose: “Sing the moon song”").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Rex reads it").assertIsDisplayed()
        picture("again-large-text")
    }

    /** One page: it only moves up and down, and nothing scrolls inside it. */
    private fun assertOnePage() {
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.HorizontalScrollAxisRange)).assertCountEquals(0)
        val pages = compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange)).fetchSemanticsNodes().size
        assertTrue("$pages parts scroll", pages <= 1)
    }

    private fun onAPhone(shape: String) {
        showShelf()
        assertOnePage()
        picture("saved-$shape")
        show(storyPlace("story_1"))
        compose.onNodeWithText("Chapter 1 of 4").assertIsDisplayed()
        assertOnePage()
        picture("story-$shape")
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
