package com.littleheroes.feature.settings

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.SongCheck
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

private const val PHONE = "w411dp-h914dp-xhdpi"
private const val SMALL_PHONE = "w320dp-h568dp-xhdpi"

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = PHONE)
class PagesTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val family = FakeHeroServices()

    private fun show(page: @Composable () -> Unit) = compose.setContent {
        LittleHeroesTheme { Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) { page() } }
    }

    private fun showLevels() = show { LearningLevelPage(family, {}) }
    private fun showSongs() = show { BrushingSongsPage(family, {}) }
    private fun levelButton(kid: String, level: String) = compose.onNode(hasText(level) and hasAnyAncestor(hasContentDescription("Level for $kid")))

    @Test
    fun kidsAndHouseholdPages() {
        show { KidsPage(family, {}) }
        picture("kids-list")
        compose.onNodeWithText("Juniper").performClick()
        compose.onNodeWithText("Save").performScrollTo().assertIsNotEnabled()
        compose.onNodeWithContentDescription("More Coins").performClick()
        picture("kids-one")
        compose.onNodeWithText("Save").performScrollTo().performClick()
        compose.onNodeWithText("Saved for Juniper.").assertExists()
        assertEquals("setBalances hero_1 650 85", family.calls.last().substringBeforeLast(' '))
    }

    @Test
    fun aParentIsAddedFromTheHouseholdPage() {
        show { KidsPage(family, {}) }
        compose.onNodeWithText("Household").performScrollTo().performClick()
        picture("kids-household")
        compose.onNodeWithText("Add a parent").performScrollTo().performClick()
        compose.onNode(hasSetTextAction() and hasText("Email")).performTextInput("sam@example.com")
        picture("kids-add-parent")
        compose.onNodeWithText("Add parent").performScrollTo().performClick()
        compose.onNodeWithText("sign in with sam@example.com", substring = true).assertExists()
    }

    private fun picture(name: String) {
        compose.waitForIdle()
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun eachKidHasTheirOwnLevel() {
        showLevels()
        levelButton("Juniper", "Medium").assertIsSelected()
        levelButton("Otis", "Easy").assertIsSelected()
        picture("levels")
        levelButton("Otis", "Hard").performClick()
        levelButton("Otis", "Hard").assertIsSelected()
        levelButton("Otis", "Easy").assertIsNotSelected()
        compose.onNodeWithText("60 seconds a move").assertIsDisplayed()
        assertEquals(listOf("setLevel hero_2 hard"), family.calls)
    }

    @Test
    fun aLevelThatDidNotSaveSaysSoBesideTheKid() {
        showLevels()
        family.failWith = Reason.Offline
        levelButton("Otis", "Hard").performClick()
        compose.onNodeWithText("Couldn't reach the server. Check your connection and try again.").performScrollTo().assertIsDisplayed()
        levelButton("Otis", "Easy").assertIsSelected()
        picture("levels-problem")
    }

    @Test
    fun theVideoCanBeTurnedOff() {
        showSongs()
        picture("songs")
        compose.onNodeWithContentDescription("15 seconds").assertIsSelected()
        compose.onNodeWithText("Show a song video").assertIsOn().performClick()
        compose.onNodeWithText("Show a song video").assertIsOff()
        compose.onNodeWithContentDescription("15 seconds").assertDoesNotExist()
        picture("songs-off")
    }

    @Test
    fun aSongIsAddedByItsLink() {
        showSongs()
        compose.onNode(hasSetTextAction()).performTextInput("https://youtu.be/aaaaaaaaaa1")
        compose.onNodeWithText("Add").performClick()
        compose.onNodeWithText("Added: Two-minute tooth party").assertIsDisplayed()
        compose.onNodeWithText("4 of 20").assertIsDisplayed()
        picture("songs-added")
    }

    @Test
    fun aBlockedVideoSaysSo() {
        family.songCheck = SongCheck.Blocked
        showSongs()
        compose.onNode(hasSetTextAction()).performTextInput("https://youtu.be/aaaaaaaaaa1")
        compose.onNodeWithText("Add").performClick()
        compose.onNodeWithText("That video isn't allowed to play inside other apps. Please pick another one.").assertIsDisplayed()
        picture("songs-bad")
    }

    @Test
    fun aRemovedStarterCanComeBack() {
        showSongs()
        compose.onNodeWithContentDescription("Remove Brush Your Teeth (Finny The Shark)").performScrollTo().performClick()
        compose.onNodeWithText("2 of 20").assertExists()
        picture("songs-removed")
        compose.onNodeWithText("Put the starter songs back").performScrollTo().performClick()
        compose.onNodeWithText("3 of 20").assertExists()
        compose.onNodeWithText("Put the starter songs back").assertDoesNotExist()
    }

    @Test
    @Config(qualifiers = SMALL_PHONE, fontScale = 1.5f)
    fun levelsWithLargeText() {
        showLevels()
        levelButton("Juniper", "Hard").performScrollTo().assertIsDisplayed()
        picture("levels-small-large-text")
    }

    @Test
    @Config(qualifiers = SMALL_PHONE, fontScale = 1.5f)
    fun songsWithLargeText() {
        showSongs()
        picture("songs-small-large-text")
        compose.onNodeWithText("Your list").performScrollTo()
        picture("songs-small-large-text-list")
    }
}
