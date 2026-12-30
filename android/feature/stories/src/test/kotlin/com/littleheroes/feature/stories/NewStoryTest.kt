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
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.click
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import com.littleheroes.core.contract.StoryVoice
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.Recorded
import com.littleheroes.core.data.StoryScene
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidNavigator
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.testing.assertReachable
import com.littleheroes.core.voice.NoVoiceException
import com.littleheroes.core.voice.StorySpeaker
import kotlinx.coroutines.CompletableDeferred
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
import java.io.ByteArrayOutputStream
import java.io.File
import java.time.Duration
import java.util.Base64
import java.util.TimeZone

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = WIDE)
class NewStoryTest {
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
    private var backs = 0
    private val maker get() = family.kid.storyMaker

    private val nav = object : KidNavigator {
        override fun open(place: KidPlace) {
            opened += place
        }
        override fun back() {
            backs++
        }
        override fun isReady(area: KidArea) = true
        override fun openParents() = Unit
    }

    /** Reads until a test says it is done. */
    private val speaker = object : StorySpeaker {
        val read = mutableListOf<String>()
        var end = CompletableDeferred<Unit>()
        var broken = false
        override suspend fun read(text: String, voice: StoryVoice) {
            read += text.take(12)
            if (broken) throw NoVoiceException()
            end.await()
        }

        fun finish() {
            end.complete(Unit)
            end = CompletableDeferred()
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

    private fun start() {
        show(makePlace)
        compose.onNodeWithText("Start the story").performClick()
        assertEquals(tellPlace, opened.last())
        show(tellPlace)
    }

    private fun wait(time: Duration) {
        compose.mainClock.advanceTimeBy(time.toMillis())
        shadowOf(Looper.getMainLooper()).idleFor(time)
        compose.waitForIdle()
    }

    @Test
    fun aKidMakesAStoryOfTheirOwn() {
        show(makePlace)
        compose.onNodeWithText("Dino Jungle").performClick()
        compose.onNodeWithText("Helping friends").performClick()
        compose.onNodeWithText("Tidied up").performScrollTo().performClick()
        compose.onNodeWithContentDescription("A bedtime wish").performScrollTo().performTextInput("My blue blanket")
        listOf("Pip", "Moss", "Drift").forEach { compose.onNodeWithText(it).performScrollTo().performClick() }
        picture("make-wide")
        compose.onNodeWithText("Start the story").performClick()
        assertEquals(
            "begin dino_jungle helping_friends wish=My blue blanket sparks=[Fed the dog, Rex's Coral Reef Expedition, Hero Cowl] friends=[Pip, Moss] from=null",
            family.calls.single(),
        )
        assertEquals(listOf(tellPlace), opened)
    }

    @Test
    fun aSavedStoryGoesOn() {
        show()
        compose.onNodeWithText("Saved 6").performClick()
        press("Make a story that goes on from The Long Nap")
        show(makePlace)
        compose.onNodeWithText("The Long Nap").assertExists()
        compose.onNodeWithText("Start the story").performClick()
        assertTrue(family.calls.single().startsWith("begin dino_jungle") && family.calls.single().endsWith("from=story_3"))
    }

    @Test
    fun thePagesTurnByThemselvesUntilGoodNight() {
        start()
        compose.onNodeWithText("Chapter 1 of 4, brave in the dark").assertIsDisplayed()
        compose.onNodeWithText("Rex is reading").assertIsDisplayed()
        speaker.finish()
        wait(Duration.ofSeconds(2))
        compose.onNodeWithText("A light in the ferns").assertIsDisplayed()
        wait(Duration.ofSeconds(2))
        compose.onNodeWithText("The lantern path").assertIsDisplayed()
        picture("read-wide")
        compose.onNodeWithText("Turn the page").performClick()
        compose.onNodeWithText("Turns by itself").performClick()
        speaker.finish()
        wait(Duration.ofSeconds(9))
        compose.onNodeWithText("Almost home").assertIsDisplayed()
        compose.onNodeWithText("Turn the page").performClick()
        compose.onNodeWithText("You earned a star sticker").assertIsDisplayed()
        compose.onNodeWithText("20 XP").assertIsDisplayed()
        compose.onNodeWithText("Turn the page").assertDoesNotExist()
        assertEquals(4, speaker.read.size)
        picture("end-wide")
        compose.onNodeWithText("Good night").performClick()
        assertEquals(2, backs)
    }

    @Test
    fun aGrownUpReadsAtTheirOwnPace() {
        show(makePlace)
        compose.onNodeWithText("Grown-up").performClick()
        start()
        compose.onNodeWithText("Turns by itself").assertDoesNotExist()
        assertEquals(emptyList<String>(), speaker.read)
        compose.onNodeWithText("Hear it").performClick()
        assertEquals(1, speaker.read.size)
    }

    @Test
    fun aBookThatIsStillOpeningCanWait() {
        maker.wait = CompletableDeferred()
        start()
        compose.onNodeWithText("Rex is opening tonight’s book").assertIsDisplayed()
        picture("open-wide")
        compose.onNodeWithText("Not now").performClick()
        assertEquals(2, backs)
        maker.wait!!.complete(Unit)
        compose.waitForIdle()
        assertEquals(emptyList<String>(), speaker.read)
    }

    @Test
    fun aPageThatDoesNotComeCanBeTriedAgain() {
        start()
        maker.problem = Reason.Unknown
        compose.onNodeWithText("Turn the page").performClick()
        compose.onNodeWithText("Rex stopped while writing the next page. Try again, or go back to bedtime.").assertIsDisplayed()
        compose.onNodeWithText("A light in the ferns").assertIsDisplayed()
        picture("trouble-wide")
        maker.problem = null
        compose.onNodeWithText("Try again").performClick()
        compose.onNodeWithText("The lantern path").assertIsDisplayed()
    }

    @Test
    fun withoutTheInternetTheBookStaysClosed() {
        family.kid.online.value = false
        start()
        compose.onNodeWithText("New pages need the internet. Your saved stories still open.").assertIsDisplayed()
        family.kid.online.value = true
        compose.onNodeWithText("Try again").performClick()
        compose.onNodeWithText("A light in the ferns").assertIsDisplayed()
    }

    @Test
    fun aRewardThatWaitsIsSaidPlainly() {
        maker.reward = Recorded.Waiting
        start()
        repeat(3) { compose.onNodeWithText("Turn the page").performClick() }
        compose.onNodeWithText("Your coins come when the tablet is online.").assertIsDisplayed()
        compose.onNodeWithText("See saved stories").performClick()
        show()
        compose.onNodeWithText("All 6").assertIsDisplayed()
    }

    @Test
    fun aTabletWithoutAVoiceLetsTheKidTurn() {
        speaker.broken = true
        start()
        compose.onNodeWithText("No voice works right now. Ask a grown-up to read this one.").assertIsDisplayed()
        wait(Duration.ofSeconds(9))
        compose.onNodeWithText("A light in the ferns").assertIsDisplayed()
    }

    @Test
    @Config(sdk = [36], qualifiers = TALL)
    fun itFitsUpright() {
        show(makePlace)
        picture("make-tall")
        compose.onNodeWithText("Start the story").assertIsDisplayed()
        start()
        repeat(3) { compose.onNodeWithText("Turn the page").performClick() }
        picture("end-tall")
        compose.onNodeWithText("Good night").assertIsDisplayed()
    }

    @Test
    @Config(sdk = [36], qualifiers = "w1000dp-h700dp-land-mdpi")
    fun largeTextStillFits() {
        RuntimeEnvironment.setFontScale(1.6f)
        show(makePlace)
        picture("make-large-text")
        compose.onNodeWithText("Start the story").assertIsDisplayed()
        start()
        picture("read-large-text")
        compose.onNodeWithText("Turn the page").assertIsDisplayed()
        repeat(3) { compose.onNodeWithText("Turn the page").performClick() }
        picture("end-large-text")
        compose.onNodeWithText("Good night").performScrollTo().assertIsDisplayed()
    }

    private fun tapWord(sentence: String, word: String) {
        val node = compose.onNodeWithText(sentence, substring = true)
        val results = mutableListOf<TextLayoutResult>()
        node.performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(results) }
        val box = results.single().getBoundingBox(results.single().layoutInput.text.text.indexOf(word) + 1)
        node.performTouchInput { click(box.center) }
        compose.waitForIdle()
    }

    @Test
    fun aTappedWordIsExplainedAndThePageWaits() {
        start()
        compose.onNodeWithText("Turn the page").performClick()
        tapWord("Juniper lit a warm", "lantern")
        compose.onNodeWithText("A light with a handle that you can carry around.").assertIsDisplayed()
        compose.onNodeWithText("l·a·n·t·er·n").assertIsDisplayed()
        picture("word-wide")
        speaker.finish()
        wait(Duration.ofSeconds(9))
        compose.onNodeWithText("The lantern path").assertIsDisplayed()
        press("Close the word")
        compose.onNodeWithText("l·a·n·t·er·n").assertDoesNotExist()
        assertEquals(1, family.calls.count { it == "explain lantern" })
    }

    @Test
    fun namesAreNotLookedUp() {
        start()
        tapWord("Juniper and Rex walked", "Juniper")
        compose.onNodeWithText("Tap the speaker to hear it again.").assertIsDisplayed()
        tapWord("Juniper and Rex walked", "Rex")
        assertTrue(family.calls.none { it.startsWith("explain") })
        assertTrue(isName("Juniper’s", "Juniper") && !isName("jungle", "Juniper", "Rex"))
        assertEquals(null, wordAt("so, yes", 2))
    }

    private fun painting(color: Int): String {
        val bytes = ByteArrayOutputStream()
        Bitmap.createBitmap(64, 48, Bitmap.Config.ARGB_8888).apply { eraseColor(color) }.compress(Bitmap.CompressFormat.PNG, 100, bytes)
        return "data:image/png;base64," + Base64.getEncoder().encodeToString(bytes.toByteArray())
    }

    @Test
    fun aPageHasTwoPictures() {
        maker.picture = painting(0xFF336699.toInt())
        start()
        assertEquals(StoryScene.entries.map { 1 to it }, maker.painted)
        compose.onNodeWithText("1, the journey").assertIsSelected()
        compose.onNodeWithText("2, the big moment").performClick()
        compose.onNodeWithText("2, the big moment").assertIsSelected()
        picture("painted-wide")
        compose.onNodeWithText("Turn the page").performClick()
        compose.onNodeWithText("1, the journey").assertIsSelected()
        assertEquals(4, maker.painted.size)
    }

    @Test
    fun aMissingPictureCanBePaintedAgain() {
        start()
        compose.onNodeWithText("This picture did not come.").assertIsDisplayed()
        maker.picture = painting(0xFF336699.toInt())
        picture("missing-picture-wide")
        compose.onNodeWithText("Paint it again").performClick()
        compose.onNodeWithText("This picture did not come.").assertDoesNotExist()
        assertEquals(1 to StoryScene.Journey, maker.painted.last())
        compose.onNodeWithText("2, the big moment").performClick()
        compose.onNodeWithText("Picture 2 did not come. This is still picture 1.").assertIsDisplayed()
    }
}
