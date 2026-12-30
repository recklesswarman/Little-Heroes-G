package com.littleheroes.feature.spelling

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import com.littleheroes.core.contract.StoryVoice
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.KidSpelling
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.Skill
import com.littleheroes.core.data.SpellingWeek
import com.littleheroes.core.data.SpellingWord
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.testing.assertReachable
import com.littleheroes.core.voice.NoVoiceException
import com.littleheroes.core.voice.StorySpeaker
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.time.Clock
import java.time.ZoneOffset
import java.util.TimeZone

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = "w411dp-h914dp-xhdpi")
class SpellingPageTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val family = FakeHeroServices()
    private val juniper = Kid("hero_1", "Juniper")
    private var hasVoice = true
    private val heard = mutableListOf<String>()
    private val speaker = object : StorySpeaker {
        override suspend fun read(text: String, voice: StoryVoice) {
            if (!hasVoice) throw NoVoiceException()
            heard += text
            awaitCancellation()
        }
    }

    @Before
    fun theSameDaysEverywhere() = TimeZone.setDefault(TimeZone.getTimeZone("UTC"))

    private fun show() = compose.setContent {
        LittleHeroesTheme {
            Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                SpellingPages(family, onBack = {}, speaker = { speaker }, clock = Clock.fixed(family.now, ZoneOffset.UTC))
            }
        }
    }

    private fun picture(name: String) {
        compose.assertReachable(name)
        compose.waitForIdle()
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { compose.onAllNodes(isRoot()).onLast().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun words(text: String): SemanticsNodeInteraction = compose.onNodeWithText(text)
    private fun spoken(text: String): SemanticsNodeInteraction = compose.onNodeWithContentDescription(text)
    private fun tap(text: String) {
        words(text).performScrollTo().performClick()
    }
    private fun field(label: String) = compose.onNode(hasSetTextAction() and hasContentDescription(label))
    private fun back() = compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }

    /** The same words may be on the page behind the sheet. */
    private fun tapLast(text: String) {
        compose.onAllNodes(hasText(text) and hasClickAction()).onLast().performClick()
    }

    private fun juniperHas(change: KidSpelling.() -> KidSpelling) =
        family.spelling.lists.update { all -> all + ("hero_1" to all.getValue("hero_1").change()) }

    @Test
    fun aParentSeesTheWordsAndHowWellTheyAreKnown() {
        show()
        words("Juniper knows 7 of 12").assertIsDisplayed()
        words("Yesterday: 10 of 12 right").assertExists()
        words("2 weeks, 13 words").assertExists()
        picture("spelling-week")
        spoken("Hear because").performClick()
        assertEquals(listOf("because"), heard)
        spoken("Stop because").performClick()
        spoken("Hear because").assertExists()
        words("Games and settings").performScrollTo()
        picture("spelling-week-lower")
        assertEquals(emptyList<String>(), family.calls)
    }

    @Test
    fun aKidWithoutWordsGetsThem() {
        show()
        words("Otis").performClick()
        words("No words for this week").assertIsDisplayed()
        words("Copy this list to Juniper").assertDoesNotExist()
        words("Practice test").assertDoesNotExist()
        picture("spelling-none")
        words("Add words").performClick()
        compose.onNode(hasText("Otis") and isToggleable()).assertIsOn()
        compose.onNode(hasText("Juniper") and isToggleable()).assertIsOff().performClick()
        field("Type or paste the words").performTextInput("garden, Bridge\nice cream, garden,planet")
        words("3 words found").assertExists()
        words("These can't be used: ice cream. A word has only letters, no spaces, and at most 24 of them.").assertExists()
        picture("spelling-add")
        spoken("Take out Bridge").performScrollTo().performClick()
        words("Add 2 words").performClick()
        assertEquals(listOf("addWords [hero_1, hero_2] [garden, planet]"), family.calls)
        words("Otis knows 0 of 2").assertIsDisplayed()
    }

    @Test
    fun aWeekNeverGetsTooManyWords() {
        show()
        words("Add words").performClick()
        compose.onNode(hasText("Add words") and hasClickAction()).assertIsNotEnabled()
        field("Type or paste the words").performTextInput("abcdefghi".map { "word$it" }.joinToString())
        words("A week has at most 20 words. Juniper would have more.").performScrollTo().assertIsDisplayed()
        words("Add 9 words").assertIsNotEnabled()
        field("Type or paste the words").performTextReplacement(("abcdefgh".map { "word$it" } + "because").joinToString())
        words("Add 9 words").assertIsEnabled()
        words("Cancel").performClick()
        words("This week").assertIsDisplayed()
    }

    @Test
    fun aWordIsCorrectedAndGetsAHint() {
        show()
        spoken("Change friend").performClick()
        words("Save").assertIsNotEnabled()
        field("Word").performTextReplacement("because")
        words("That word is on the list already.").assertExists()
        words("Save").assertIsNotEnabled()
        field("Word").performTextReplacement("two words")
        words("Use only letters, without spaces. At most 24.").assertExists()
        field("Word").performTextReplacement("friends")
        field("Hint, if you want one").performTextInput("I have two friends.")
        words("Hear how Rex says it").performScrollTo().performClick()
        assertEquals(listOf("friends. I have two friends."), heard)
        words("Save").performScrollTo().performClick()
        assertEquals(listOf("changeWord hero_1 week_4 friend friends I have two friends."), family.calls)
        words("Change this word").assertDoesNotExist()
        spoken("Change friends").performClick()
        words("Remove word").performScrollTo().performClick()
        assertEquals("removeWord hero_1 week_4 friends", family.calls.last())
        spoken("Change friends").assertDoesNotExist()
    }

    @Test
    fun aNewWeekKeepsTheTrickyWordsWhenAsked() {
        show()
        words("New week").performClick()
        words("Start a new week for Juniper?").assertIsDisplayed()
        picture("spelling-new-week")
        words("because and school stay on the new list too.").assertExists()
        tap("Not yet")
        assertEquals(emptyList<String>(), family.calls)
        words("New week").performClick()
        tap("Keep the tricky ones")
        words("Keep the tricky ones").assertIsOn()
        tap("Start new week")
        assertEquals(listOf("startNewWeek hero_1 week_4 true"), family.calls)
        words("Juniper knows 0 of 2").assertIsDisplayed()
        words("3 weeks, 25 words").assertExists()
    }

    @Test
    fun aListIsCopiedToTheOtherKid() {
        family.spelling.lists.update { it + ("hero_2" to KidSpelling(week = SpellingWeek("wk", family.now, listOf(SpellingWord("o1", "garden"))))) }
        show()
        tap("Copy this list to Otis")
        words("Copy 12 words to Otis?").assertIsDisplayed()
        words("Otis has 1 word this week. Words already there are not added twice.").assertExists()
        compose.onNode(hasText("Add to Otis's list") and isSelectable()).assertIsSelected()
        words("Replace Otis's list").performClick()
        tap("Copy")
        assertEquals(listOf("copyWords hero_1 hero_2 true"), family.calls)
        words("Otis").performScrollTo().performClick()
        words("Otis knows 0 of 12").assertIsDisplayed()
        words("1 week, 1 word").assertExists()
    }

    @Test
    fun thePracticeTestShowsWhatTheKidWrote() {
        show()
        tap("Practice test")
        words("10 of 12 right").assertIsDisplayed()
        words("Juniper, yesterday at 6:00 PM").assertExists()
        words("Juniper wrote “becuse”").assertExists()
        words("Juniper left it empty").assertExists()
        words("Tuesday").assertExists()
        words("8 of 12").assertExists()
        words("December 11").assertExists()
        picture("spelling-test")
        spoken("Hear school").performClick()
        assertEquals(listOf("school"), heard)
        back()
        words("This week").assertIsDisplayed()
    }

    @Test
    fun aPastWeekIsUsedAgain() {
        show()
        tap("Past weeks")
        words("jump, house, made and 7 more\nKnows 8 of 10").assertExists()
        words("funny, blue, and about\nKnows 2 of 3").assertExists()
        picture("spelling-past")
        words("December 14").performClick()
        words("Juniper's words").assertIsDisplayed()
        picture("spelling-old-week")
        spoken("Change very").performScrollTo().performClick()
        field("Word").performTextReplacement("every")
        words("Save").performScrollTo().performClick()
        assertEquals("changeWord hero_1 week_3 very every ", family.calls.last())
        tap("Use these words this week")
        assertEquals("useAgain hero_1 week_3", family.calls.last())
        words("Juniper knows 8 of 10").assertIsDisplayed()
    }

    @Test
    fun aPastWeekIsDeletedAfterAQuestion() {
        show()
        tap("Past weeks")
        words("December 14").performClick()
        tap("Delete this week")
        words("Delete the words of December 14?").assertIsDisplayed()
        picture("spelling-delete")
        tap("Keep them")
        assertEquals(emptyList<String>(), family.calls)
        tap("Delete this week")
        tapLast("Delete")
        assertEquals(listOf("deleteWeek hero_1 week_3"), family.calls)
        words("Past weeks").assertIsDisplayed()
        words("December 14").assertDoesNotExist()
        words("December 7").assertExists()
    }

    @Test
    fun everySettingIsSavedByItself() {
        show()
        tap("Games and settings")
        words("Which One Is Right?").assertIsOff()
        picture("spelling-settings")
        tap("Which One Is Right?")
        words("Which One Is Right?").assertIsOn()
        tap("Hear and Spell")
        spoken("More words in a round").performScrollTo().performClick()
        words("6").assertExists()
        spoken("Fewer words in a round").performClick()
        tap("Review past weeks")
        tap("Spelling Words")
        words("Remind me on Monday").assertIsOn()
        tap("Remind me on Monday")
        words("Remind me on Monday").assertIsOff()
        picture("spelling-settings-changed")
        assertEquals(
            listOf("setGame hero_1 Pick true", "setGame hero_1 Hear false", "setRoundWords hero_1 6", "setRoundWords hero_1 5", "setPastWeeks hero_1 false", "setSpelling hero_1 false", "setNewWordsReminder hero_1 false"),
            family.calls,
        )
        words("Otis").performScrollTo().performClick()
        words("Hear and Spell").assertIsOn()
    }

    @Test
    fun aChangeThatFailsSaysSoAndKeepsWhatWasTyped() {
        family.failWith = Reason.Cancelled
        show()
        words("Add words").performClick()
        field("Type or paste the words").performTextInput("garden")
        words("Add 1 word").performClick()
        words("Nothing changed. Enter your PIN to make changes.").performScrollTo().assertIsDisplayed()
        words("1 word found").assertExists()
        back()
        words("Nothing changed. Enter your PIN to make changes.").assertDoesNotExist()
    }

    @Test
    fun aDeviceWithoutAVoiceSaysSo() {
        hasVoice = false
        show()
        spoken("Hear because").performClick()
        words("This device has no voice to read with.").assertExists()
    }

    @Test
    fun oneKidHasNothingToChoose() {
        (family.family.kids as MutableStateFlow).value = listOf(juniper)
        show()
        words("Juniper knows 7 of 12").assertIsDisplayed()
        words("Copy this list to Otis").assertDoesNotExist()
        words("Add words").performClick()
        words("For").assertDoesNotExist()
    }

    @Test
    fun theSheetsLookAsInTheSketch() {
        val week = family.spelling.lists.value.getValue("hero_1").week!!
        val state = SpellingState(listOf(juniper), family.spelling.lists.value)
        val model = SpellingViewModel(family, speaker)
        compose.setContent {
            LittleHeroesTheme {
                Surface(color = MaterialTheme.colorScheme.surfaceContainerLow) {
                    SheetBody(state) { ChangeWordForm(juniper, week, week.words.first(), state, model) {} }
                }
            }
        }
        picture("spelling-word")
        words("Save").assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = "w360dp-h640dp-xhdpi", fontScale = 1.6f)
    fun smallScreenWithLargeText() {
        juniperHas { copy(week = week?.copy(words = listOf(SpellingWord("w1", "x".repeat(24), skill = Skill(tries = 1))) + week!!.words.drop(1))) }
        show()
        picture("spelling-small-large-text")
        words("Games and settings").performScrollTo().performClick()
        words("Words in a round").performScrollTo()
        picture("spelling-settings-small-large-text")
        words("A round pays 25 coins, up to 20 rounds a day, together with the other learning games.").performScrollTo().assertIsDisplayed()
    }

    /** The owner's phone. */
    @Test
    @Config(qualifiers = "w360dp-h792dp-port-xhdpi")
    fun narrowPhone() {
        show()
        picture("spelling-narrow")
        tap("Copy this list to Otis")
        picture("spelling-narrow-copy")
        words("Cancel").performScrollTo().assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = "w792dp-h360dp-land-xhdpi")
    fun phoneOnItsSide() {
        show()
        picture("spelling-on-its-side")
        words("Add words").performScrollTo().performClick()
        compose.onNode(hasText("Add words") and hasClickAction()).assertIsDisplayed()
        picture("spelling-add-on-its-side")
    }

    @Test
    @Config(qualifiers = "w1280dp-h800dp-land-mdpi")
    fun wideTablet() {
        show()
        picture("spelling-wide")
        words("Add words").performClick()
        words("Cancel").assertIsDisplayed()
        picture("spelling-add-wide")
    }
}
