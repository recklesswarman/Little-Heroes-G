package com.littleheroes.feature.learning.spelling

import android.graphics.Bitmap
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasStateDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import com.littleheroes.core.contract.SpellingGame
import com.littleheroes.core.data.KidSpelling
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.SpellingWeek
import com.littleheroes.core.data.SpellingWord
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.ReadAloud
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidNavigator
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.testing.assertReachable
import com.littleheroes.feature.learning.learningEntry
import java.io.File
import java.time.Duration
import kotlin.random.Random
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

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w1280dp-h800dp-land-mdpi")
class SpellingGamesTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val services = FakeHeroServices()
    private val kid = services.kid
    private val spoken = mutableListOf<String>()
    private val went = mutableListOf<String?>()
    private val scope = KidScope(services, kid.juniper, object : KidNavigator {
        override fun open(place: KidPlace) {
            went += place.detail
        }
        override fun back() {
            went += "back"
        }
        override fun isReady(area: KidArea) = true
        override fun openParents() = Unit
    })
    private val voice = object : ReadAloud {
        override val speaking: String? = null
        override fun speak(text: String) {
            spoken += text
        }
        override fun speakSlowly(text: String) {
            spoken += "slowly $text"
        }
        override fun stop() = Unit
    }

    private fun show(content: @Composable () -> Unit) {
        compose.activityRule.scenario.onActivity {
            it.setContent { LittleHeroesTheme { CompositionLocalProvider(LocalReadAloud provides voice) { Surface(Modifier.fillMaxSize(), content = content) } } }
        }
        idle()
    }

    private fun idle(millis: Long = 0) {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(millis))
        compose.waitForIdle()
    }

    private fun button(text: String) = compose.onAllNodes((hasText(text) or hasContentDescription(text)) and hasClickAction()).onFirst()

    private fun press(text: String) {
        button(text).performClick()
        idle()
    }

    private fun words(vararg texts: String, hint: String = "") {
        services.spelling.lists.update { all ->
            all + ("hero_1" to KidSpelling(week = SpellingWeek("week_9", services.now, texts.mapIndexed { i, text -> SpellingWord("x$i", text, hint) })))
        }
    }

    /** Only the few words that these tests need are real ones here. */
    private val realWords: RealWords = { all -> all.intersect(setOf("frond", "cold", "would", "sold")) }
    private fun open(detail: String) = show { SpellingArea(scope, SpellingPlace.of(detail)!!, realWords) }

    private lateinit var model: SpellingViewModel
    private val asking get() = (model.state as SpellingState.Playing).asking

    private fun play(game: SpellingGame, week: String? = null, seed: Int = 5) {
        model = SpellingViewModel(kid.spelling, game, week, SpellingGame.entries.associateWith { it.name }, realWords, { services.now }, Random(seed))
        idle()
        show { PlayPage(scope, model) }
    }

    private fun write(word: String) = word.forEach { press(it.toString()) }

    /** A letter that isn't used yet: the word's own places come before those. */
    private fun free(letter: String) {
        compose.onAllNodes(hasText(letter) and hasClickAction()).onLast().performClick()
        idle()
    }

    /** Answers the word that is asked now. */
    private fun right() {
        when (model.game) {
            SpellingGame.Pick -> model.pick(asking.word.text)
            SpellingGame.Missing -> model.pick(lettersOf(asking.word.text)[asking.missingAt].text)
            SpellingGame.Mix -> lettersOf(asking.word.text).forEach { own ->
                val now = asking
                model.place(now.mixed.indices.first { it !in now.used && now.mixed[it].key == own.key })
            }
            else -> {
                model.cover()
                lettersOf(asking.word.text).forEach { model.type(it.key) }
                model.check()
            }
        }
        idle(SpellingViewModel.CHEER_MS)
    }

    private fun finish() {
        while (model.state is SpellingState.Playing) right()
    }

    @Test
    fun theWordsAndTheirGames() {
        show { learningEntry.content(scope, "spelling") }
        // This one looks in the real list of words, on another thread.
        compose.waitUntil(5_000) { compose.onAllNodesWithText("Hear and Spell").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("You know 7 of 12").assertIsDisplayed()
        press("Hear because")
        assertEquals(listOf("because"), spoken)
        compose.onAllNodes(hasStateDescription("you know this one")).assertCountEquals(7)
        compose.onNodeWithText("Which One Is Right?").assertDoesNotExist()
        press("Hear and Spell")
        press("Practice Test")
        press("Review past weeks")
        assertEquals(listOf<String?>("spelling/play/hear/", "spelling/play/test/", "spelling/past"), went)
    }

    @Test
    fun oldWordsCanBePlayedToo() {
        open("spelling/past")
        compose.onNodeWithText("December 14").assertIsDisplayed()
        compose.onNodeWithText("8 of 10").assertIsDisplayed()
        press("December 14")
        assertEquals("spelling/week/week_3", went.last())
        open(went.last()!!)
        compose.onNodeWithText("Words from December 14").assertIsDisplayed()
        compose.onNodeWithText("Review past weeks").assertDoesNotExist()
        press("Look, Cover, Spell")
        assertEquals("spelling/play/cover/week_3", went.last())
        assertEquals(SpellingPlace.Play(SpellingGame.Cover, "week_3"), SpellingPlace.of(went.last()!!))
        assertEquals(SpellingPlace.Play(SpellingGame.Hear, null), SpellingPlace.of("spelling/play/hear/"))
        assertEquals(SpellingPlace.Words(null), SpellingPlace.of("spelling/play/nothing/"))
    }

    @Test
    fun withoutWordsItAsksForAGrownUp() {
        services.spelling.lists.update { it - "hero_1" }
        open("spelling")
        compose.onNodeWithText("No words for this week yet").assertIsDisplayed()
        compose.onNodeWithText("Review past weeks").assertDoesNotExist()
        press("Play another game")
        assertEquals(listOf<String?>("back"), went)
        open("spelling/past")
        compose.onNodeWithText("No old words yet").assertIsDisplayed()
        play(SpellingGame.Hear)
        compose.onNodeWithText("No words for this week yet").assertIsDisplayed()
    }

    @Test
    fun aParentCanHideThePastWeeks() {
        services.spelling.lists.update { all -> all.mapValues { (_, it) -> it.copy(settings = it.settings.copy(pastWeeks = false)) } }
        open("spelling")
        compose.onNodeWithText("Hear and Spell").assertIsDisplayed()
        compose.onNodeWithText("Review past weeks").assertDoesNotExist()
    }

    @Test
    fun hearAndSpellFromTheMissToTheStars() {
        words("friend", hint = "My friend likes to play.")
        play(SpellingGame.Hear)
        assertEquals("it is said by itself", listOf("friend. My friend likes to play."), spoken)
        press("Slowly")
        assertEquals("slowly friend", spoken.last())
        button("Check it").assertIsNotEnabled()
        compose.onNodeWithText("friend").assertDoesNotExist()
        write("frend")
        press("Check it")
        compose.onNodeWithText("So close! The green letters are right. Fix the rest.").assertIsDisplayed()
        compose.onNodeWithContentDescription("Your letters: f, r, e, n, d. Right from the start: 2").assertExists()
        press("i")
        compose.onNodeWithContentDescription("Your letters: f, r, i").assertExists()
        press("Delete")
        write("ei")
        press("Check it")
        compose.onNodeWithText("Tricky one! Look at the word, then write it.").assertIsDisplayed()
        compose.onNodeWithText("friend").assertIsDisplayed()
        press("Delete")
        write("iend")
        press("Check it")
        compose.onNodeWithText("You got it! Way to keep trying.").assertIsDisplayed()
        idle(SpellingViewModel.CHEER_MS)
        assertEquals("a round has five words, and the miss comes back", 6, asking.total)
        finish()
        assertEquals("one word counts once for how well it is known", listOf("answered friend false"), services.calls.filter { it.startsWith("answered") })
        assertEquals("finish world_quiz_spelling_hear 4 of 5", services.calls.last())
        compose.onNodeWithText("Right on the first try: 4 of 5").assertIsDisplayed()
        compose.onNodeWithText("Words to practice").assertIsDisplayed()
        press("Pick another game")
        assertEquals("back", went.last())
        press("Play again")
        button("Check it").assertIsDisplayed()
    }

    @Test
    fun marksComeByThemselvesAndOddLettersHaveAKey() {
        words("don't", "Bjørn")
        play(SpellingGame.Hear)
        button("ø").assertIsDisplayed()
        repeat(2) {
            if (asking.word.text == "don't") {
                write("dont")
                compose.onNodeWithText("'", useUnmergedTree = true).assertDoesNotExist()
                press("Check it")
                assertTrue(asking.isRight)
                idle(SpellingViewModel.CHEER_MS)
            } else {
                write("bjørn")
                press("Check it")
                assertTrue(asking.isRight)
                idle(SpellingViewModel.CHEER_MS)
            }
        }
    }

    @Test
    fun aMissingLetter() {
        words("because")
        play(SpellingGame.Missing)
        val right = lettersOf("because")[asking.missingAt].text
        val wrong = asking.answers.first { it != right }
        assertEquals(3, asking.answers.size)
        press(wrong)
        compose.onNodeWithText("Not that one. Say the word slowly. What do you hear?").assertIsDisplayed()
        compose.onNode(hasStateDescription("Not this one")).assertExists()
        press(right)
        compose.onNodeWithText("You got it! Way to keep trying.").assertIsDisplayed()
        assertEquals(listOf("answered because false"), services.calls)
    }

    @Test
    fun mixedUpLetters() {
        words("night")
        play(SpellingGame.Mix)
        assertFalse(asking.mixed.joinToString("") { it.key } == "night")
        press("h")
        press("Take back h")
        assertTrue(asking.typed.isEmpty())
        press("n")
        press("i")
        press("Start this word over")
        assertTrue(asking.typed.isEmpty())
        write("nihgt")
        compose.onNodeWithText("So close! The green letters are right. Fix the rest.").assertIsDisplayed()
        // The two right ones stay. The others are free again, though the last try still shows them.
        "ght".forEach { free(it.toString()) }
        assertTrue(asking.isRight)
    }

    @Test
    fun lookCoverSpell() {
        words("water")
        play(SpellingGame.Cover)
        compose.onNodeWithText("water").assertIsDisplayed()
        press("Cover it!")
        compose.onNodeWithText("water").assertDoesNotExist()
        assertEquals("said again when it is covered", listOf("water", "water"), spoken)
        write("wa")
        press("Look again")
        compose.onNodeWithText("water").assertIsDisplayed()
        press("Cover it!")
        write("water")
        press("Check it")
        assertTrue(asking.isRight)
        assertEquals("looking again is no miss", listOf("answered water true"), services.calls)
    }

    @Test
    fun whichOneIsRight() {
        words("could")
        play(SpellingGame.Pick)
        val wrong = asking.answers.first { it != "could" }
        press(wrong)
        compose.onNodeWithText("Look at each letter. Try another one!").assertIsDisplayed()
        press("could")
        assertTrue(asking.isRight)
    }

    @Test
    fun thePracticeTestTellsAtTheEnd() {
        words("friend", "night", "water")
        play(SpellingGame.Test)
        repeat(3) {
            if (asking.word.text == "friend") write("frend") else write(asking.word.text)
            press("Next word")
            compose.onNodeWithText("So close! The green letters are right. Fix the rest.").assertDoesNotExist()
        }
        compose.onNodeWithText("You got 2 of 3!").assertIsDisplayed()
        compose.onNodeWithText("You wrote frend").assertIsDisplayed()
        assertTrue(services.calls.any { it.startsWith("tested week_9") && "frend" in it })
        assertEquals("finish world_quiz_spelling_test 2 of 3", services.calls.last())
        press("Practice now")
        assertEquals("friend", asking.word.text)
        assertEquals(SpellingGame.Hear, model.game)
        finish()
        assertEquals("finish world_quiz_spelling_hear 5 of 5", services.calls.last())
    }

    @Test
    fun aRefusedPaymentCanBeTriedAgain() {
        words("night")
        play(SpellingGame.Hear)
        repeat(4) { right() }
        services.failWith = Reason.Refused
        right()
        compose.onNodeWithText("Your coins aren't here yet").assertIsDisplayed()
        services.failWith = null
        press("Try again")
        compose.onNodeWithText("You finished it!").assertIsDisplayed()
    }

    private fun savePicture(name: String) {
        compose.assertReachable(name)
        repeat(6) {
            Thread.sleep(30)
            idle(100)
        }
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        val bitmap = compose.onNode(isRoot()).captureToImage().asAndroidBitmap()
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private val scrolls = SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange)

    /** It fits on the screen, and nothing scrolls. */
    private fun fits(name: String) {
        val range = compose.onNode(scrolls).fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange]
        assertEquals("$name is too high", 0f, range.maxValue())
    }

    /** Every page in one window. The games themselves must [fit]; the rest may scroll. */
    private fun pages(shape: String, fit: Boolean = true) {
        val page = { name: String ->
            savePicture("spelling-$name-$shape")
            if (fit) fits(name)
        }
        open("spelling")
        savePicture("spelling-words-$shape")
        compose.onNodeWithText("Review past weeks").performScrollTo().assertIsDisplayed()
        open("spelling/past")
        savePicture("spelling-past-$shape")

        words("friend", "because", "elephants")
        play(SpellingGame.Hear)
        button("a").assertHeightIsAtLeast(44.dp)
        button("Hear it").assertHeightIsAtLeast(48.dp)
        val word = asking.word.text
        lettersOf(word).dropLast(2).forEach { model.type(it.key) }
        idle()
        page("hear")
        model.type("x")
        model.check()
        idle()
        page("hear-close")
        model.type("x")
        model.check()
        idle()
        page("hear-tricky")
        play(SpellingGame.Missing)
        page("missing")
        play(SpellingGame.Mix)
        repeat(3) { model.place(it) }
        idle()
        page("mix")
        play(SpellingGame.Cover)
        page("look")
        press("Cover it!")
        page("cover")
        play(SpellingGame.Pick)
        model.pick(asking.answers.first { it != asking.word.text })
        idle()
        page("pick")
        play(SpellingGame.Hear)
        model.type("x")
        model.check()
        idle()
        finish()
        savePicture("spelling-done-$shape")
        play(SpellingGame.Test)
        page("test")
        model.type("x")
        model.check()
        idle()
        finish()
        savePicture("spelling-tested-$shape")
        compose.onNodeWithText("You wrote x").assertExists()
        compose.onNodeWithText("Practice now").performScrollTo().assertIsDisplayed()
        services.spelling.lists.update { it - "hero_1" }
        open("spelling")
        savePicture("spelling-none-$shape")
        compose.onAllNodesWithText("Play another game").assertCountEquals(1)
    }

    @Test
    fun picturesWide() = pages("wide")

    @Test
    @Config(qualifiers = "w800dp-h1280dp-port-mdpi")
    fun picturesTall() = pages("tall")

    @Test
    @Config(qualifiers = "w360dp-h792dp-port-mdpi")
    fun picturesOfAPhone() = pages("phone")

    @Test
    @Config(qualifiers = "w792dp-h360dp-land-mdpi")
    fun picturesOfAPhoneOnItsSide() = pages("phone-side")

    @Test
    @Config(qualifiers = "w1007dp-h601dp-land-mdpi")
    fun picturesOfASmallTablet() = pages("small-tablet")

    @Test
    @Config(qualifiers = "w360dp-h792dp-port-mdpi", fontScale = 1.5f)
    fun picturesOfLargeTextOnAPhone() = pages("phone-large", fit = false)

    @Test
    @Config(qualifiers = "w1280dp-h800dp-land-mdpi", fontScale = 1.5f)
    fun picturesOfLargeText() = pages("wide-large", fit = false)
}
