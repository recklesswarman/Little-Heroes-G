package com.littleheroes.feature.rex

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import com.littleheroes.core.contract.PhraseKind
import com.littleheroes.core.contract.RexPhrase
import com.littleheroes.core.contract.RexVoice
import com.littleheroes.core.contract.StoryVoice
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.RexSettings
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.testing.assertReachable
import com.littleheroes.core.voice.NoVoiceException
import com.littleheroes.core.voice.StorySpeaker
import kotlinx.coroutines.awaitCancellation
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = "w411dp-h914dp-xhdpi")
class RexPageTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val family = FakeHeroServices()
    private var topics = 0
    private val heard = mutableListOf<Pair<String, StoryVoice>>()
    private var hasVoice = true
    private val speaker = object : StorySpeaker {
        override suspend fun read(text: String, voice: StoryVoice) {
            if (!hasVoice) throw NoVoiceException()
            heard += text to voice
            awaitCancellation()
        }
    }

    private fun show() = compose.setContent {
        LittleHeroesTheme {
            Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                RexPages(family, onBack = {}, onBlockedTopics = { topics++ }, speaker = { speaker })
            }
        }
    }

    private fun picture(name: String) {
        compose.assertReachable(name)
        compose.waitForIdle()
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun changingAPhraseFitsTheSheet() {
        val phrase = RexPhrase("cp_a", "You are doing an amazing job today, {name}!", PhraseKind.Encourage)
        val model = RexViewModel(family, speaker)
        compose.setContent {
            LittleHeroesTheme {
                Surface(color = MaterialTheme.colorScheme.surfaceContainerLow) {
                    DraftForm(Draft(phrase, phrase.id, phrase.text, phrase.kind), RexState(), RexSettings(), model)
                }
            }
        }
        picture("rex-phrase")
        words("Save").assertIsDisplayed()
    }

    private fun words(text: String): SemanticsNodeInteraction = compose.onNodeWithText(text)
    private fun tap(text: String) {
        words(text).performScrollTo().performClick()
    }

    @Test
    fun everyRuleIsSavedByItself() {
        show()
        words("Kids can chat with Rex").assertIsOn()
        words("8 PM").assertIsSelected()
        words("Brushing teeth").assertIsOn()
        picture("rex")
        tap("Kids can chat with Rex")
        words("Kids can chat with Rex").assertIsOff()
        tap("9 PM")
        words("9 PM").assertIsSelected()
        tap("9 PM")
        words("Gentle").performScrollTo().performClick()
        tap("No limit")
        tap("Drinking water")
        tap("Brushing teeth")
        picture("rex-lower")
        assertEquals(
            listOf("setChat false", "setRexBedtime 21", "setTone Gentle", "setChatsADay 999", "setHabits [Brushing, Toys, Water]", "setHabits [Toys, Water]"),
            family.calls,
        )
        tap("Blocked topics")
        assertEquals(1, topics)
    }

    @Test
    fun aLimitFromElsewhereStillShows() {
        family.rex.settings.value = RexSettings(chatsADay = 15)
        show()
        words("15").performScrollTo().assertIsSelected()
    }

    @Test
    fun listeningToAVoiceDoesNotPickIt() {
        show()
        tap("Rex's voice")
        words("Puck").assertIsSelected()
        picture("rex-voice")
        compose.onNodeWithContentDescription("Hear Charon").performClick()
        assertEquals(listOf("Rawr! Hi, I'm Rex! This is my Charon voice!" to RexVoice.Charon.sound), heard)
        assertEquals(emptyList<String>(), family.calls)
        compose.onNodeWithContentDescription("Stop Charon").performClick()
        compose.onNodeWithContentDescription("Hear Charon").assertIsDisplayed()
        tap("Kore")
        words("Kore").assertIsSelected()
        assertEquals(listOf("setRexVoice Kore"), family.calls)
    }

    @Test
    fun aDeviceWithoutAVoiceSaysSo() {
        hasVoice = false
        show()
        tap("Rex's voice")
        compose.onNodeWithContentDescription("Hear Puck").performClick()
        words("This device has no voice to read with.").assertIsDisplayed()
    }

    @Test
    fun aPhraseIsAddedAndHeardWithTheKidsName() {
        show()
        tap("What Rex says")
        picture("rex-phrases")
        words("Add").performClick()
        words("Save").assertIsNotEnabled()
        compose.onNode(hasSetTextAction()).performTextInput("  Well done, {name}! ")
        words("Hear it").performClick()
        assertEquals("  Well done, Juniper! ", heard.single().first)
        words("Save").performScrollTo().performClick()
        assertEquals(listOf("addPhrase Mine Well done, {name}!"), family.calls)
        compose.onNode(hasText("Mine") and isSelectable()).performScrollTo().performClick()
        words("Well done, {name}!").assertIsDisplayed()
    }

    @Test
    fun aPhraseIsChangedOrDeleted() {
        val phrase = RexPhrase("cp_a", "Rawr!", PhraseKind.Playful)
        family.rex.settings.value = RexSettings(phrases = listOf(phrase, RexPhrase("cp_b", "Hello!", PhraseKind.Curiosity)))
        show()
        tap("What Rex says")
        compose.onNodeWithContentDescription("Change: Rawr!").performClick()
        words("Save").assertIsNotEnabled()
        compose.onNode(hasSetTextAction()).performTextReplacement("Roar!")
        words("Save").performScrollTo().performClick()
        assertEquals(listOf("changePhrase cp_a Playful Roar!"), family.calls)

        compose.onNodeWithContentDescription("Change: Hello!").performClick()
        compose.onNode(hasText("Curiosity") and isSelectable()).assertIsSelected()
        words("Delete").performScrollTo().performClick()
        words("Delete this phrase?").assertIsDisplayed()
        words("Keep it").performClick()
        assertEquals(1, family.calls.size)
        words("Delete").performScrollTo().performClick()
        compose.onAllNodes(hasText("Delete")).onLast().performClick()
        assertEquals("removePhrase cp_b", family.calls.last())

        // The last one stays: Rex always has something to say.
        compose.onNodeWithContentDescription("Change: Roar!").performClick()
        words("Delete").assertDoesNotExist()
    }

    @Test
    fun theStartListComesBackAfterAQuestion() {
        family.rex.settings.value = RexSettings(phrases = listOf(RexPhrase("cp_a", "Rawr!", PhraseKind.Mine)))
        show()
        tap("What Rex says")
        tap("Bring back the start list")
        words("Keep mine").performClick()
        assertEquals(emptyList<String>(), family.calls)
        tap("Bring back the start list")
        words("Bring it back").performClick()
        assertEquals(listOf("restorePhrases"), family.calls)
        words("Bring back the start list").performScrollTo().assertIsNotEnabled()
    }

    @Test
    fun aChangeThatFailsSaysSoAndChangesNothing() {
        family.failWith = Reason.Cancelled
        show()
        tap("10 PM")
        words("Nothing changed. Enter your PIN to make changes.").performScrollTo().assertIsDisplayed()
        words("8 PM").assertIsSelected()
    }

    @Test
    @Config(qualifiers = "w360dp-h640dp-xhdpi", fontScale = 1.6f)
    fun smallScreenWithLargeText() {
        show()
        picture("rex-small-large-text")
        tap("What Rex says")
        picture("rex-phrases-small-large-text")
        words("Bring back the start list").performScrollTo().assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = "w1280dp-h800dp-land-mdpi")
    fun wideTablet() {
        show()
        picture("rex-wide")
    }
}
