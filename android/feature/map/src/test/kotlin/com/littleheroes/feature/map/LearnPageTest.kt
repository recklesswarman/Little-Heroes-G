package com.littleheroes.feature.map

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import com.littleheroes.core.data.Skill
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidNavigator
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.testing.FakeHeroServices
import java.io.File
import kotlinx.coroutines.flow.update
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = "w1172dp-h776dp-land-mdpi")
class LearnPageTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val services = FakeHeroServices().apply {
        kid.learning.learner.update {
            it.copy(
                skills = mapOf("K.OA.A.5" to Skill(mastery = 30, tries = 3), "K.OA.A.4" to Skill(mastery = 60, tries = 2), "realm:number_galaxy" to Skill(mastery = 80, tries = 4, streak = 3)),
                stars = mapOf("rex_number_dash" to 1, "number_galaxy" to 2),
            )
        }
    }
    private val opened = mutableListOf<KidPlace>()
    private var hasStories = true
    private val nav = object : KidNavigator {
        override fun open(place: KidPlace) {
            opened += place
        }
        override fun back() = Unit
        override fun isReady(area: KidArea) = area != KidArea.Stories || hasStories
        override fun openParents() = Unit
    }

    private fun show(picture: String? = null) {
        compose.setContent {
            LittleHeroesTheme { Surface(Modifier.fillMaxSize()) { MapScreen(KidScope(services, services.kid.juniper, nav)) } }
        }
        compose.onNodeWithText("Learn").performClick()
        compose.waitForIdle()
        if (picture != null) {
            val file = File("build/screenshots/$picture.png").apply { parentFile?.mkdirs() }
            file.outputStream().use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    @Test
    fun wideTablet() = assertLearn("learn-wide")

    @Test
    @Config(qualifiers = "w800dp-h1160dp-port-mdpi")
    fun tallTablet() = assertLearn("learn-tall")

    private fun assertLearn(picture: String) {
        show(picture)
        // What needs practice comes first, and says what to work on.
        compose.onNodeWithContentDescription("Rex's Number Dash, 1 of 3 stars, next for you").assertIsDisplayed().assertIsSelected()
        compose.onNodeWithText("Add and subtract within 5 (and within 10) from memory.").assertIsDisplayed()
        compose.onNodeWithContentDescription("1 of 3 stars. You know 45%.").assertExists()
        compose.onNodeWithText("Play").performClick()
        assertEquals(listOf(KidPlace(KidArea.Learning, "rex_number_dash")), opened)
    }

    @Test
    fun practiceOpensItsOwnPlace() {
        show()
        for ((card, button) in listOf(
            "Spelling Words, practice" to "Open the words", "Math Lab, practice" to "Open the lab", "Letter Sounds, practice" to "Open the cards", "Picture books, practice" to "Open the books",
        )) {
            compose.onNodeWithContentDescription(card).performClick()
            compose.onNodeWithText(button).performClick()
        }
        assertEquals(listOf(KidPlace(KidArea.Learning, "spelling"), KidPlace(KidArea.Learning, "math"), KidPlace(KidArea.Learning, "letters"), KidPlace(KidArea.Stories, "books")), opened)
    }

    @Test
    fun aParentCanTurnSpellingOff() {
        services.spelling.lists.update { all -> all.mapValues { (_, it) -> it.copy(settings = it.settings.copy(on = false)) } }
        show()
        compose.onNodeWithContentDescription("Math Lab, practice").assertIsDisplayed()
        compose.onAllNodesWithContentDescription("Spelling Words, practice").assertCountEquals(0)
    }

    @Test
    fun lettersSayHowManyWereHeard() {
        show()
        compose.onNodeWithContentDescription("Letter Sounds, practice").performClick()
        compose.onNodeWithText("You have heard 14 of 26 letters. Try a new one!").assertIsDisplayed()
        services.kid.learning.learner.update { it.copy(letters = emptySet()) }
        compose.onNodeWithText("Tap a letter and hear its sound.").assertIsDisplayed()
    }

    @Test
    fun everyGameIsThereAndBooksOnlyWhenTheyAreReady() {
        hasStories = false
        show()
        for (game in listOf("Math Mountain", "Read-Along", "Word Wall", "Reading Rocket").map { "Rex's $it" } + listOf("Number Galaxy", "Phonics Forest", "Nature Lab", "Shape Kingdom", "Emotion Safari")) {
            compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasContentDescription(game, substring = true))
        }
        compose.onAllNodesWithContentDescription("Picture books, practice").assertCountEquals(0)
    }

    private fun assertPhone(picture: String) {
        show(picture)
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.HorizontalScrollAxisRange)).assertCountEquals(0)
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange)).assertCountEquals(1)
        compose.onNodeWithText("Play").performScrollTo().assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = "w360dp-h792dp-port-mdpi")
    fun phone() = assertPhone("learn-phone")

    @Test
    @Config(qualifiers = "w792dp-h360dp-land-mdpi")
    fun phoneOnItsSide() = assertPhone("learn-phone-side")

    @Test
    @Config(qualifiers = "w360dp-h640dp-port-mdpi", fontScale = 1.5f)
    fun smallScreenWithLargeText() {
        show("learn-small-large-text")
        compose.onNodeWithText("Play").performScrollTo().assertIsDisplayed()
    }
}
