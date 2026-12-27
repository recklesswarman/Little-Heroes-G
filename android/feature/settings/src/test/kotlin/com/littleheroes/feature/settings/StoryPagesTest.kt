package com.littleheroes.feature.settings

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowDialog
import java.io.File

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = "w411dp-h914dp-xhdpi")
class StoryPagesTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val family = FakeHeroServices()

    private fun show() = compose.setContent {
        LittleHeroesTheme {
            Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                StoryControlsPage(family, {}, now = { family.now })
            }
        }
    }

    private fun tap(text: String) = compose.onNodeWithText(text).performScrollTo().performClick()
    private fun back() = compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
    private fun choice(group: String, text: String) =
        compose.onNode(hasText(text) and isSelectable() and hasAnyAncestor(hasContentDescription(group)))

    private fun picture(name: String) {
        compose.waitForIdle()
        val dialog = ShadowDialog.getLatestDialog()?.takeIf { it.isShowing }?.window?.decorView
        val bitmap = if (dialog == null) {
            compose.onRoot().captureToImage().asAndroidBitmap()
        } else {
            Bitmap.createBitmap(dialog.width, dialog.height, Bitmap.Config.ARGB_8888).also { picture ->
                compose.runOnUiThread { dialog.draw(Canvas(picture)) }
            }
        }
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun theHubShowsEachKidAndTheWholeFamily() {
        show()
        compose.onNodeWithText("Ages 5 to 6, simple").assertIsDisplayed()
        compose.onNodeWithText("Juniper she/her, pet they/them").assertIsDisplayed()
        compose.onNodeWithText("4 events, latest today").assertIsDisplayed()
        picture("stories")
        choice("Kid", "Otis").performClick()
        compose.onNodeWithText("Ages 3 to 4, very simple").assertIsDisplayed()
        compose.onNodeWithText("Otis he/him, pet it/its").assertIsDisplayed()
    }

    @Test
    fun aReadingLevelIsSavedWithDone() {
        show()
        tap("Reading level")
        choice("Reading level", "Ages 5 to 6, simple").assertIsSelected()
        picture("stories-level")
        choice("Reading level", "Ages 7 to 8, richer").performClick()
        assertEquals(emptyList<String>(), family.calls)
        compose.onNodeWithText("Done").performClick()
        compose.onNodeWithText("Ages 7 to 8, richer").assertIsDisplayed()
        assertEquals(listOf("changeProfile hero_1 [Sevens]"), family.calls)
    }

    @Test
    fun aKidCannotBeIt() {
        show()
        tap("Pronouns")
        choice("Juniper", "it/its").assertDoesNotExist()
        choice("Juniper’s pet", "it/its").performScrollTo().performClick()
        picture("stories-pronouns")
        compose.onNodeWithText("Done").performScrollTo().performClick()
        assertEquals(listOf("changeProfile hero_1 [pet It]"), family.calls)
    }

    @Test
    fun theMoodSheet() {
        show()
        tap("Story mood")
        choice("Story mood", "Calm and sleepy").assertIsSelected()
        picture("stories-mood")
    }

    @Test
    fun removingAFriendAsksFirst() {
        show()
        tap("Story friends")
        compose.onNodeWithContentDescription("Remove Drift").performClick()
        picture("stories-friends")
        tap("Keep")
        assertEquals(emptyList<String>(), family.calls)
        compose.onNodeWithContentDescription("Remove Drift").performClick()
        tap("Remove")
        compose.onNodeWithText("Drift").assertDoesNotExist()
        tap("Clear Juniper’s story memory")
        compose.onNodeWithText("You can’t undo it", substring = true).assertExists()
        tap("Clear memory")
        compose.onNodeWithText("No story friends yet").assertIsDisplayed()
        assertEquals(listOf("forgetFriend hero_1 Drift", "clearMemory hero_1"), family.calls)
    }

    @Test
    fun topicsAreBlockedAndUnblocked() {
        show()
        tap("Blocked topics")
        picture("stories-topics")
        compose.onNode(hasSetTextAction()).performTextInput("Loud dogs")
        compose.onNodeWithText("Add").performClick()
        compose.onNodeWithText("loud dogs").assertIsDisplayed()
        compose.onNodeWithText("6 of 20").assertIsDisplayed()
        compose.onNodeWithContentDescription("Remove spiders").performClick()
        compose.onNodeWithText("spiders").assertDoesNotExist()
        back()
        compose.onNodeWithText("Whole family").assertIsDisplayed()
    }

    @Test
    fun ideas() {
        show()
        tap("Story ideas")
        picture("stories-ideas")
        compose.onNode(hasSetTextAction()).performTextInput("3 owls")
        compose.onNodeWithText("Add").performClick()
        compose.onNodeWithText("Keep it to one short, gentle sentence, with no numbers, links or quotes.").assertIsDisplayed()
        compose.onNodeWithText("Fresh ideas").performScrollTo().performClick()
        compose.onNodeWithText("Fresh ideas").assertIsOff()
    }

    @Test
    fun theLogSaysWhatWhyAndWhen() {
        show()
        tap("Safety log")
        compose.onNodeWithText("A chapter used the backup text").assertIsDisplayed()
        compose.onNodeWithText("A scary word came up").assertIsDisplayed()
        picture("stories-log")
        tap("Clear the log")
        tap("Clear it for good")
        compose.onNodeWithText("Nothing to show").assertIsDisplayed()
        assertEquals(listOf("clearSafetyLog"), family.calls)
    }

    @Test
    @Config(qualifiers = "w320dp-h568dp-xhdpi", fontScale = 1.5f)
    fun smallPhoneWithLargeText() {
        show()
        picture("stories-small-large-text")
        tap("Pronouns")
        picture("stories-pronouns-small-large-text")
        compose.onNodeWithText("Done").performScrollTo().performClick()
        tap("Story friends")
        compose.onNodeWithContentDescription("Remove Pip").performScrollTo().performClick()
        picture("stories-friends-small-large-text")
    }
}
