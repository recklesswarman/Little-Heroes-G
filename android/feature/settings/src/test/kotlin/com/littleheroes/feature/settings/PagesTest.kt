package com.littleheroes.feature.settings

import com.littleheroes.core.testing.assertFits
import android.graphics.Bitmap
import android.graphics.Color
import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.text.TextLayoutResult
import coil3.ColorImage
import coil3.ImageLoader
import coil3.SingletonImageLoader
import coil3.annotation.DelicateCoilApi
import coil3.decode.DataSource
import coil3.intercept.Interceptor
import coil3.request.SuccessResult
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
import androidx.compose.ui.test.onAllNodesWithText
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
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

private const val PHONE = "w360dp-h792dp-port-xhdpi"

private const val SMALL_PHONE = "w320dp-h568dp-xhdpi"

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = PHONE)
class PagesTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val family = FakeHeroServices()

    /** Plain colors for pictures: a real one loads off the test's thread, and can outlive the test. */
    @OptIn(DelicateCoilApi::class)
    @Before
    fun fakePictures() = SingletonImageLoader.setUnsafe(
        ImageLoader.Builder(RuntimeEnvironment.getApplication())
            .components { add(Interceptor { SuccessResult(ColorImage(Color.GRAY, 64, 64), it.request, DataSource.MEMORY) }) }
            .build(),
    )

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
        picture("kids-one")
        compose.onNodeWithText("Coins, points and level").performScrollTo().performClick()
        compose.onNodeWithText("Save").performScrollTo().assertIsNotEnabled()
        compose.onNodeWithContentDescription("More Coins").performClick()
        compose.onNodeWithText("Save").performScrollTo().performClick()
        compose.onNodeWithText("Saved for Juniper.").assertExists()
        assertEquals("setBalances hero_1 650 85", family.calls.last().substringBeforeLast(' '))
    }

    /** How many lines this text takes. A single word on two lines is broken. */
    private fun lines(text: String): Int {
        val results = mutableListOf<TextLayoutResult>()
        compose.onAllNodesWithText(text, useUnmergedTree = true).onFirst().performScrollTo().performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(results) }
        return results.single().lineCount
    }

    @Test
    @Config(qualifiers = SMALL_PHONE, fontScale = 1.5f)
    fun kidsWithLargeText() {
        show { KidsPage(family, {}) }
        picture("kids-small-large-text")
        for (word in listOf("Level", "Streak", "Coins", "Points")) assertEquals(word, 1, lines(word))
    }

    @Test
    fun onlyScreenReadersGetTheFamilyCode() {
        show { KidsPage(family, {}) }
        compose.onNodeWithText("Household").performScrollTo().performClick()
        compose.onNode(SemanticsMatcher.expectValue(SemanticsProperties.IsSensitiveData, true)).assertIsDisplayed()
    }

    @Test
    fun aKidsPictureLikesAndLearningAreChanged() {
        show { KidsPage(family, {}) }
        compose.onNodeWithText("Juniper").performClick()

        compose.onNodeWithText("Change picture").performScrollTo().performClick()
        compose.onNodeWithText("Super Pup").performScrollTo().performClick()
        picture("kids-picture")
        compose.onNodeWithText("Use this").performScrollTo().performClick()
        assert(family.calls.last().contains("avatar=assets/avatars/super-pup.svg")) { family.calls.last() }

        compose.onNodeWithText("Habits and interests").performScrollTo().performClick()
        compose.onNodeWithText("Reading Time").performScrollTo().performClick()
        compose.onNodeWithText("Space").performScrollTo().performClick()
        picture("kids-likes")
        compose.onNodeWithText("Save").performScrollTo().performClick()
        assert(family.calls.last().contains("interests=[Space], habits=[reading_homework]")) { family.calls.last() }
        compose.onNodeWithText("Back").performScrollTo().performClick()

        compose.onNodeWithText("Learning").performScrollTo().performClick()
        compose.onNodeWithText("Adjust by itself").performScrollTo().performClick()
        picture("kids-learning")
        compose.onNodeWithText("Save").performScrollTo().performClick()
        assertEquals("setAdjustsItself hero_1 false", family.calls.last())
    }

    @Test
    fun joiningAnotherHouseholdWarnsFirst() {
        show { KidsPage(family, {}) }
        compose.onNodeWithText("Household").performScrollTo().performClick()
        compose.onNodeWithText("Join another household").performScrollTo().performClick()
        compose.onNode(hasSetTextAction() and hasText("Family code")).performTextInput("hero-4821")
        picture("kids-join")
        compose.onNodeWithText("Join").performScrollTo().performClick()
        compose.onNodeWithText("Move this phone to HERO-4821?").assertIsDisplayed()
        assert(family.calls.none { it.startsWith("joinHousehold") })
        compose.onAllNodesWithText("Join")[1].performClick()
        assertEquals("joinHousehold HERO-4821", family.calls.last())
    }

    @Test
    fun aTaskIsChangedAddedAndDeleted() {
        show { TasksPage(family, {}, {}) }
        picture("tasks-list")
        compose.onNodeWithText("Clean up toys").performScrollTo().performClick()
        compose.onNodeWithText("Save").performScrollTo().assertIsNotEnabled()
        compose.onNodeWithContentDescription("More Coins").performScrollTo().performClick()
        picture("tasks-one")
        compose.onNodeWithText("Save").performScrollTo().performClick()
        compose.onNodeWithText("Saved Clean up toys.").assertExists()
        assertEquals("saveChore task Clean up toys Afternoon 40 15 [hero_1] true", family.calls.last())

        compose.onNodeWithText("Add a task").performScrollTo().performClick()
        compose.onNode(hasSetTextAction() and hasText("What to do")).performTextInput("Water the plants")
        picture("tasks-add")
        compose.onNodeWithText("Add task").performScrollTo().performClick()
        assertEquals("saveChore task Water the plants  25 10 [] false", family.calls.last())

        compose.onNodeWithText("Make your bed").performScrollTo().performClick()
        compose.onNodeWithText("Delete this task").performScrollTo().performClick()
        compose.onNodeWithText("Delete").performClick()
        assertEquals("removeChore task bed", family.calls.last())
    }

    @Test
    fun brushingSettingsAreSaved() {
        show { TasksPage(family, {}, {}) }
        compose.onNodeWithText("Brushing and timers").performScrollTo().performClick()
        picture("tasks-routines")
        compose.onNodeWithText("3 minutes").performScrollTo().performClick()
        assertEquals("setBattleSeconds 180", family.calls.last())
        compose.onAllNodesWithText("Floss first")[0].performScrollTo().performClick()
        assertEquals("setReminder hero_1 floss false", family.calls.last())
    }

    @Test
    fun aKidIsAdded() {
        show { KidsPage(family, {}) }
        compose.onNodeWithText("Add a kid").performScrollTo().performClick()
        compose.onNode(hasSetTextAction() and hasText("Name")).performTextInput("Pip")
        picture("kids-add")
        compose.onNodeWithText("Add kid").performScrollTo().performClick()
        compose.onNodeWithText("Pip was added.").assertExists()
        assertEquals("addKid Pip easy pre_reader [] [] 50 0", family.calls.last())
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
        compose.assertFits(name)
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
        compose.onNodeWithText("Small song video").assertIsOff().performClick()
        compose.onNodeWithText("Small song video").assertIsOn()
        compose.onNodeWithContentDescription("15 seconds").assertDoesNotExist()
        picture("songs-small")
        compose.onNodeWithText("Small song video").performClick()
        compose.onNodeWithText("Show a song video").assertIsOn().performClick()
        compose.onNodeWithText("Show a song video").assertIsOff()
        compose.onNodeWithContentDescription("15 seconds").assertDoesNotExist()
        compose.onNodeWithText("Small song video").assertDoesNotExist()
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

    @Test
    @Config(qualifiers = PHONE, fontScale = 2f)
    fun kidsAndHouseholdPagesWithLargestText() = kidsAndHouseholdPages()

    @Test
    @Config(qualifiers = WIDE_PHONE)
    fun kidsAndHouseholdPagesOnAWiderPhone() = kidsAndHouseholdPages()
}

private const val WIDE_PHONE = "w411dp-h914dp-xhdpi"
