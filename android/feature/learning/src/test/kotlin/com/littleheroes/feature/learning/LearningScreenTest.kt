package com.littleheroes.feature.learning

import android.graphics.Bitmap
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasStateDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.data.Earned
import com.littleheroes.core.data.Learner
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.Skill
import com.littleheroes.core.data.SkillArea
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.ReadAloud
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidNavigator
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.testing.assertReachable
import com.littleheroes.feature.learning.math.MathLabPage
import com.littleheroes.feature.learning.math.MathLabViewModel
import com.littleheroes.feature.learning.quiz.LearningGame
import com.littleheroes.feature.learning.quiz.Quiz
import com.littleheroes.feature.learning.read.FakeEars
import com.littleheroes.feature.learning.read.LocalEars
import java.io.File
import java.time.Duration
import java.time.Instant
import kotlin.random.Random
import kotlinx.coroutines.flow.update
import org.junit.Assert.assertEquals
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
class LearningScreenTest {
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
        override fun stop() = Unit
    }
    private val pet = LearningPet.of("1")
    private val ears = FakeEars()

    private fun show(content: @Composable () -> Unit) {
        compose.activityRule.scenario.onActivity {
            it.setContent { LittleHeroesTheme { CompositionLocalProvider(LocalReadAloud provides voice, LocalEars provides ears) { Surface(Modifier.fillMaxSize(), content = content) } } }
        }
        idle()
    }

    private fun idle(millis: Long = 0) {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(millis))
        compose.waitForIdle()
    }

    private fun press(text: String) {
        compose.onAllNodes((hasText(text) or hasContentDescription(text)) and hasClickAction()).onFirst().performClick()
        idle()
    }

    private lateinit var quiz: Quiz

    private fun openQuiz(id: String, count: Int = 4, level: LearningLevel = LearningLevel.Medium): QuizViewModel {
        val game = LearningGame.of(id)!!
        val learner = Learner(SkillArea.entries.associateWith { level })
        val model = QuizViewModel(game, pet.name, kid) { Quiz(game, learner, pet.name, Instant.EPOCH, count, Random(5)).also { quiz = it } }
        idle()
        show { QuizPage(scope, game, pet, model) { went += it.id } }
        return model
    }

    private fun QuizViewModel.right() {
        answer(quiz.now.question.right)
        idle(QuizViewModel.CHEER_MS)
    }

    private fun QuizViewModel.wrong() {
        answer(quiz.now.question.answers.indices.first { it != quiz.now.question.right })
        idle()
    }

    private fun QuizViewModel.finish() = repeat(quiz.queue.size - quiz.at) { right() }

    private fun savePicture(name: String) {
        compose.assertReachable(name)
        repeat(6) {
            Thread.sleep(50)
            idle(100)
        }
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        val bitmap = compose.onNode(isRoot()).captureToImage().asAndroidBitmap()
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun aRoundFromTheFirstQuestionToTheStars() {
        val model = openQuiz("rex_math_mountain")
        compose.onNodeWithText("You can do this, Juniper! Take your time.").assertIsDisplayed()
        compose.onNodeWithContentDescription("Question 1 of 4").assertIsDisplayed()
        press("Hear it")
        assertEquals(listOf(quiz.now.question.text), spoken)
        press(quiz.now.question.answers[quiz.now.question.right])
        compose.onNodeWithText("Yes! Great thinking!").assertIsDisplayed()
        idle(QuizViewModel.CHEER_MS)
        compose.onNodeWithContentDescription("Question 2 of 4").assertIsDisplayed()
        model.finish()
        compose.onNodeWithText("Three stars, Juniper! Amazing!").assertIsDisplayed()
        compose.onNodeWithContentDescription("3 of 3 stars").assertIsDisplayed()
        compose.onNodeWithText("+25").assertIsDisplayed()
        assertEquals("finish world_quiz_rex_math_mountain 4 of 4", services.calls.last())
        press("Next: Rex's Read-Along")
        press("Back to the map")
        assertEquals(listOf<String?>("rex_read_along", "back"), went)
        press("Play again")
        compose.onNodeWithContentDescription("Question 1 of 4").assertIsDisplayed()
    }

    @Test
    fun aMissGivesTheHintAndCountsOnce() {
        val model = openQuiz("rex_reading_rocket")
        val asked = quiz.now
        model.wrong()
        compose.onNodeWithText(asked.question.hint).assertIsDisplayed()
        compose.onNode(hasStateDescription("Not this one")).assertExists()
        assertEquals(listOf("answered ${asked.skill} false"), services.calls)
        model.answer(asked.question.right)
        idle()
        compose.onNodeWithText("You got it! Way to keep trying.").assertIsDisplayed()
        assertEquals("the second try adds nothing", 1, services.calls.size)
    }

    @Test
    fun threeInARowMoveTheLevel() {
        val model = openQuiz("rex_number_dash")
        repeat(3) { model.right() }
        assertTrue("levelMoved Math Hard" in services.calls)
        compose.onNodeWithText("Super challenge: 3 in a row!").assertIsDisplayed()
    }

    @Test
    fun aRefusedPaymentCanBeTriedAgain() {
        val model = openQuiz("shape_kingdom", count = 1)
        model.answer(quiz.now.question.right)
        services.failWith = Reason.Refused
        idle(QuizViewModel.CHEER_MS)
        compose.onNodeWithText("Your coins aren't here yet").assertIsDisplayed()
        services.failWith = null
        press("Try again")
        compose.onNodeWithText("You finished it!").assertIsDisplayed()
    }

    @Test
    fun withoutInternetTheCoinsAreOnTheirWay() {
        kid.online.value = false
        openQuiz("shape_kingdom", count = 1).finish()
        compose.onNodeWithText("Your coins are on their way", substring = true).assertIsDisplayed()
        compose.onAllNodesWithText("+0").assertCountEquals(0)
    }

    @Test
    fun afterTheLastPaidRoundItSaysSo() {
        kid.learning.pay = Earned()
        openQuiz("shape_kingdom", count = 1).finish()
        compose.onNodeWithText("You have all of today's learning coins", substring = true).assertIsDisplayed()
    }

    @Test
    fun lettersSpeakAndTheCheckTeaches() {
        show { learningEntry.content(scope, "letters") }
        compose.onNodeWithText("Tap a letter, Juniper! You know 14 of 26.").assertIsDisplayed()
        press("Z, zebra")
        assertEquals("Z. Z says zzz, like zebra.", spoken.last())
        compose.onNodeWithText("Tap a letter, Juniper! You know 15 of 26.").assertIsDisplayed()
        compose.onNodeWithText("Which letter says “ah”, like apple?").assertIsDisplayed()
        press("H h")
        compose.onNodeWithText("Apple starts with A. Try again!").assertIsDisplayed()
        press("A a")
        compose.onNodeWithText("Yes! Apple starts with A.").assertIsDisplayed()
        press("Next sound")
        compose.onNodeWithText("Find the letter B b for ball!").assertIsDisplayed()
        assertEquals(listOf("heardLetter Z", "answered RF.K.3.a false"), services.calls)
        press("Quiz me!")
        assertEquals(listOf<String?>("rex_word_wall"), went)
    }

    @Test
    fun buttonsAreBigEnough() {
        openQuiz("rex_math_mountain")
        compose.onNode(hasText("Hear it") and hasClickAction()).assertHeightIsAtLeast(48.dp)
        compose.onNodeWithContentDescription("Back").assertHeightIsAtLeast(48.dp)
    }

    @Test
    fun everyGameOpensByItsName() {
        learningGames.forEach { game ->
            assertTrue(game.next() in learningGames)
            assertTrue(game.scene != 0)
        }
        assertEquals(12, learningGames.size)
        show { learningEntry.content(scope, "rex_number_dash") }
        compose.onNodeWithText("Rex's Number Dash").assertIsDisplayed()
    }

    @Test
    fun readingOutLoudFromTheFirstWordToTheNextSentence() {
        openQuiz("rex_read_along")
        val asked = quiz.now
        val sentence = asked.question.sentence!!
        press("Hear Rex read it")
        press(sentence.substringBefore(' '))
        assertEquals(listOf(sentence, sentence.substringBefore(' ')), spoken)
        press("Read it!")
        compose.onNodeWithText("I am listening. Read it out loud!").assertIsDisplayed()
        ears.hear(sentence.substringBeforeLast(' ').substringBeforeLast(' '))
        idle()
        compose.onNodeWithText("Nice try!", substring = true).assertIsDisplayed()
        press("Read it again")
        press("I'm done!")
        assertTrue(ears.isStopped)
        ears.hear(sentence)
        idle()
        compose.onNodeWithText("Great reading! You read that all by yourself!").assertIsDisplayed()
        assertEquals("a miss, and nothing for the second try", listOf("answered ${asked.skill} false"), services.calls)
        press("Next")
        compose.onNodeWithContentDescription("Question 2 of 5").assertIsDisplayed()
        compose.onNodeWithText("Tap a word if you want to hear it first.").assertIsDisplayed()
    }

    @Test
    fun aWholeReadAlongPays() {
        openQuiz("rex_read_along", count = 2)
        repeat(2) {
            press("Read it!")
            ears.hear(quiz.now.question.sentence!!)
            idle()
            press("Next")
        }
        assertEquals("finish world_read_along_rex_read_along 2 of 2", services.calls.last())
        compose.onNodeWithText("Three stars, Juniper! Amazing!").assertIsDisplayed()
    }

    @Test
    fun listeningEndsByItself() {
        openQuiz("rex_read_along")
        press("Read it!")
        compose.mainClock.advanceTimeBy(8_100)
        idle()
        assertTrue(ears.isStopped)
    }

    private fun readingPictures(shape: String) {
        openQuiz("rex_read_along")
        savePicture("read-$shape")
        press("Read it!")
        savePicture("read-listening-$shape")
        ears.hear(quiz.now.question.sentence!!.substringBeforeLast(' ').substringBeforeLast(' '))
        savePicture("read-try-$shape")
        ears.isAllowed = false
        press("Read it again")
        savePicture("read-may-i-$shape")
        press("Tap the words instead")
        savePicture("read-tapping-$shape")
    }

    @Test
    fun readingWide() = readingPictures("wide")

    @Test
    @Config(qualifiers = TALL)
    fun readingTall() = readingPictures("tall")

    @Test
    fun theMathLabAsksAndOpensGames() {
        show { learningEntry.content(scope, "math") }
        compose.onNodeWithText("Good next step").assertIsDisplayed()
        press("Number Play")
        press("Race in Number Dash")
        assertEquals(listOf<String?>("math/number-play", "rex_number_dash"), went)
    }

    @Test
    fun aGameThatDoesNotOpenOffersTheRace() {
        show { learningEntry.content(scope, "math/make-a-ten") }
        compose.onNodeWithText("Opening Make a Ten…").assertIsDisplayed()
        compose.mainClock.advanceTimeBy(30_100)
        idle()
        compose.onNodeWithText("Make a Ten didn't open").assertIsDisplayed()
        press("Try again")
        compose.onNodeWithText("Opening Make a Ten…").assertIsDisplayed()
        compose.mainClock.advanceTimeBy(30_100)
        idle()
        press("Race in Number Dash")
        compose.onNodeWithText("Rex's Number Dash").assertIsDisplayed()
        assertTrue("it never opened, so it doesn't count", services.calls.isEmpty())
    }

    /** With a new view model, which looks at the kid's skills again. */
    private fun openMathLab() {
        val model = MathLabViewModel(kid.learning, pet.name)
        idle()
        show { MathLabPage(scope, pet.name, model, {}, {}) }
    }

    private fun mathPictures(shape: String) {
        show { learningEntry.content(scope, "math") }
        savePicture("math-$shape")
        // The hardest skill now has answers in words.
        kid.learning.learner.update { it.copy(skills = mapOf("K.CC.C.6" to Skill(mastery = 20, tries = 1, misses = 1))) }
        openMathLab()
        press("3 apples")
        savePicture("math-words-$shape")
        press("5 apples")
        savePicture("math-words-right-$shape")
        show { learningEntry.content(scope, "math/make-a-ten") }
        savePicture("math-opening-$shape")
        compose.mainClock.advanceTimeBy(30_100)
        savePicture("math-lost-$shape")
    }

    @Test
    fun mathWide() = mathPictures("wide")

    @Test
    @Config(qualifiers = TALL)
    fun mathTall() = mathPictures("tall")

    private fun pictures(shape: String) {
        openQuiz("rex_math_mountain")
        savePicture("quiz-$shape")
        openQuiz("rex_number_dash")
        savePicture("quiz-picture-$shape")
        openQuiz("rex_number_dash", level = LearningLevel.Hard)
        savePicture("quiz-line-$shape")
        openQuiz("rex_reading_rocket").wrong()
        savePicture("quiz-hint-$shape")
        openQuiz("emotion_safari", count = 20)
        savePicture("quiz-long-$shape")
        openQuiz("phonics_forest").finish()
        savePicture("quiz-done-$shape")
        show { learningEntry.content(scope, "letters") }
        savePicture("letters-$shape")
        press("H h")
        press("A a")
        savePicture("letters-check-$shape")
    }

    @Test
    fun picturesWide() = pictures("wide")

    @Test
    @Config(qualifiers = TALL)
    fun picturesTall() = pictures("tall")

    @Test
    @Config(qualifiers = "w500dp-h800dp-port-mdpi", fontScale = 1.3f)
    fun picturesOfASmallWindow() = pictures("small")

    /** One page: it only moves up and down, and nothing scrolls inside it. */
    private fun assertOnePage() {
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.HorizontalScrollAxisRange)).assertCountEquals(0)
        val pages = compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange)).fetchSemanticsNodes().size
        assertTrue("$pages parts scroll", pages <= 1)
    }

    private fun onAPhone(shape: String) {
        for (id in listOf("rex_math_mountain", "rex_number_dash", "rex_reading_rocket", "emotion_safari")) {
            val model = openQuiz(id)
            assertOnePage()
            compose.onNodeWithText("Hear it").assertIsDisplayed()
            model.wrong()
            assertOnePage()
            savePicture("quiz-$id-$shape")
        }
        openQuiz("phonics_forest").finish()
        assertOnePage()
        compose.onNodeWithText("Back to the map").performScrollTo().assertIsDisplayed()
        savePicture("quiz-done-$shape")
        show { learningEntry.content(scope, "letters") }
        assertOnePage()
        savePicture("letters-$shape")
        show { learningEntry.content(scope, "math") }
        assertOnePage()
        savePicture("math-$shape")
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
