package com.littleheroes.feature.inbox

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import coil3.ImageLoader
import coil3.SingletonImageLoader
import coil3.annotation.DelicateCoilApi
import coil3.asImage
import coil3.decode.DataSource
import coil3.request.SuccessResult
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.ShopPart
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeVoice
import com.littleheroes.core.testing.assertFits
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalTime
import java.util.TimeZone

/** Boards 397 to 404 in docs/sketches/weekly-items. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w360dp-h792dp-port-xhdpi")
class WeeklyItemsTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val family = TestFamily()
    private val weekly = family.fake.weeklyItems
    private val oldZone = TimeZone.getDefault()
    private var timesToRewards = 0

    @OptIn(DelicateCoilApi::class)
    @Before
    fun setUp() {
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"))
        SingletonImageLoader.setUnsafe(
            ImageLoader.Builder(compose.activity).components {
                add { chain -> SuccessResult(moon().asImage(), chain.request, DataSource.NETWORK) }
            }.build(),
        )
    }

    @After
    fun tearDown() = TimeZone.setDefault(oldZone)

    private fun moon(): Bitmap {
        val bitmap = Bitmap.createBitmap(300, 300, Bitmap.Config.ARGB_8888)
        val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
        val canvas = android.graphics.Canvas(bitmap)
        canvas.drawCircle(150f, 150f, 130f, paint.apply { color = 0xFFCCE5FF.toInt() })
        canvas.drawCircle(110f, 120f, 30f, paint.apply { color = 0xFF8FB4D9.toInt() })
        canvas.drawCircle(190f, 190f, 40f, paint)
        return bitmap
    }

    private fun openInbox() = compose.setContent {
        LittleHeroesTheme { Surface(Modifier.fillMaxSize()) { InboxTab(family, family.clock, tools = FakeVoice().tools, onOpenRewards = { timesToRewards++ }) } }
    }

    private fun openSettings() = compose.setContent {
        LittleHeroesTheme { Surface(Modifier.fillMaxSize()) { WeeklyItemsPage(family, onBack = {}) } }
    }

    private fun unlock() {
        (family.fake.unlock.unlockedUntil as MutableStateFlow<Instant?>).value = family.fake.now.plusSeconds(600)
    }

    private fun text(text: String) = compose.onNodeWithText(text)
    private fun label(text: String) = compose.onNodeWithContentDescription(text)
    private fun calls() = family.calls.filterNot { it.startsWith("series ") }
    private fun back() {
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
    }

    private fun picture(name: String, node: SemanticsNodeInteraction = compose.onRoot()) {
        compose.waitForIdle()
        val file = File("build/screenshots/weekly-$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { node.captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
        compose.assertFits(name)
    }

    @Test
    fun aThemeIsPickedAndCanBeChanged() {
        weekly.ask()
        openInbox()
        text("4 things waiting for you").assertIsDisplayed()
        text("Saturday, 9:30 PM").assertExists()
        text("Pick a theme").performClick()
        text("Use this theme").assertIsNotEnabled()
        text("Under the sea").performClick()
        label("Your theme").performTextReplacement("Moon trip")
        text("Use this theme").performScrollTo().performClick()
        text("Moon trip week").assertIsDisplayed()
        text("The new items are made Sunday at 9:30 PM. Then they wait in your Inbox.").assertIsDisplayed()

        text("Change the theme").performClick()
        text("Garden").performClick()
        text("Use this theme").performScrollTo().performClick()
        text("Garden week").assertIsDisplayed()
        assertEquals(listOf("setTheme Moon trip", "setTheme Garden"), calls())
        back()
        // The question is answered.
        text("3 requests waiting for you").assertIsDisplayed()
        text("Pick a theme").assertDoesNotExist()
    }

    @Test
    fun surpriseMeTakesOneTap() {
        weekly.ask()
        openInbox()
        text("Surprise me").performClick()
        text("A surprise theme").assertIsDisplayed()
        assertEquals(listOf("setTheme surprise"), calls())
    }

    @Test
    fun aThemeTheServerRefusesSaysWhy() {
        weekly.ask()
        openInbox()
        text("Pick a theme").performClick()
        label("Your theme").performTextInput("Spiders")
        family.fake.failWith = Reason.Refused
        text("Use this theme").performScrollTo().performClick()
        compose.onNode(hasText("The server said no", substring = true)).assertExists()
        text("Use this theme").assertExists()
    }

    @Test
    fun theCardShowsPicturesOnlyWhileUnlocked() {
        weekly.ready(trying = 2, leftOut = 1)
        openInbox()
        text("8 new items to check").assertExists()
        text("2 more are still being made. They come to your Inbox too.").assertExists()
        text("1 item couldn't be made this week.").assertExists()
        assertTrue(family.calls.isEmpty())
        unlock()
        text("Space week: 8 new items to check").assertExists()
        assertEquals(listOf("series 2026-12-26"), family.calls)
    }

    @Test
    fun itemsAreAnsweredOneByOneAndTogether() {
        weekly.ready()
        openInbox()
        text("See the items").performClick()
        text("11 items to check").assertIsDisplayed()
        label("Deny Rocket Jump Boots").performScrollTo().performClick()
        text("Rocket Jump Boots").assertDoesNotExist()
        label("Approve Moon Rover").performScrollTo().performClick()
        text("9 items to check").assertExists()
        family.fake.failWith = Reason.Offline
        text("Approve all 9").performClick()
        text("9 items to check").assertExists()
        compose.onNode(hasText("That didn't work", substring = true)).assertExists()
        family.fake.failWith = null
        text("Approve all 9").performClick()
        text("10 new items are in the shop").assertIsDisplayed()
        text("The kids get an alert. The item you denied was not added.").assertIsDisplayed()
        assertEquals("answerItems no HeroGear", calls().first())
        text("Open Rewards").performClick()
        assertEquals(1, timesToRewards)
        text("See the items").assertDoesNotExist()
    }

    @Test
    fun anItemIsChangedMadeAgainAndApproved() {
        weekly.ready()
        openInbox()
        text("See the items").performClick()
        text("Moon Foam Blaster").performClick()
        text("10% stronger in the brushing battle").assertIsDisplayed()
        label("Higher: Price").performClick()
        label("Higher: Price").performClick()
        label("150 coins").assertExists()
        text("Change").performScrollTo().performClick()
        text("Approve").assertDoesNotExist()
        back()
        text("Change").performScrollTo().performClick()
        label("Name").performScrollTo().performTextReplacement("Star Blaster")
        text("Save").performScrollTo().performClick()
        compose.onAllNodesWithText("Star Blaster").onFirst().assertExists()
        repeat(3) { text("Make again").performScrollTo().performClick() }
        text("Make again").assertIsNotEnabled()
        text("You can't make this one again.").assertExists()
        label("Lower: Price").performScrollTo().performClick()
        text("Approve").performClick()
        text("10 items to check").assertExists()
        assertEquals(
            // Each new price is there before what comes after it.
            listOf("changeItem Weapon Moon Foam Blaster 150", "changeItem Weapon Star Blaster 150", "makeAgain Weapon", "makeAgain Weapon", "makeAgain Weapon", "changeItem Weapon Star Blaster 145", "answerItems yes Weapon"),
            calls(),
        )
    }

    @Test
    fun aNewPriceIsSavedWhenTheParentLeaves() {
        weekly.ready()
        openInbox()
        text("See the items").performClick()
        text("Moon Foam Blaster").performClick()
        label("Lower: Price").performClick()
        assertTrue(calls().isEmpty())
        back()
        assertEquals(listOf("changeItem Weapon Moon Foam Blaster 135"), calls())
        assertEquals(135, weekly.now.items.first().price)
        text("11 items to check").assertExists()
    }

    @Test
    fun closingThePinScreenGoesBackToTheInbox() {
        weekly.ready()
        openInbox()
        family.fake.failWith = Reason.Cancelled
        text("See the items").performClick()
        text("See the items").assertIsDisplayed()
        family.fake.failWith = Reason.Offline
        text("See the items").performClick()
        text("The new items can't load").assertIsDisplayed()
        family.fake.failWith = null
        text("Try again").performClick()
        text("11 items to check").assertIsDisplayed()
    }

    @Test
    fun theSettingsAreSaved() {
        openSettings()
        compose.onNode(isToggleable()).assertIsOff().performClick()
        compose.onNode(isToggleable()).assertIsOn()
        text("Ask me for a theme").performClick()
        text("Mon").performClick()
        text("Make the items 1 hour to 4 days after the question.").assertExists()
        text("Save").assertIsNotEnabled()
        text("Fri").performClick()
        label("Lower: Time").performClick()
        text("Save").performClick()
        text("Fri, 9 PM").assertExists()
        text("Parts of the shop").performClick()
        text("Furniture").performClick()
        text("Save").performClick()
        text("10 of 11").assertExists()
        text("Most a price can be").performClick()
        label("Higher: Price").performClick()
        text("Save").performClick()
        text("325 coins").assertExists()

        val saved = weekly.overview.value.settings
        assertTrue(saved.on)
        assertEquals(DayOfWeek.FRIDAY to LocalTime.of(21, 0), saved.askAt.day to saved.askAt.time)
        assertFalse(ShopPart.Furniture in saved.parts)
        assertEquals(325, saved.maxPrice)
        text("This week's theme").assertDoesNotExist()
    }

    @Test
    fun theThemeCanAlsoBeSetFromTheSettings() {
        weekly.ask()
        openSettings()
        text("This week's theme").performScrollTo().performClick()
        text("No theme yet").assertIsDisplayed()
        text("Change the theme").performClick()
        text("Pirates").performClick()
        text("Use this theme").performScrollTo().performClick()
        text("Pirates week").assertIsDisplayed()
        back()
        text("New items every week").assertIsDisplayed()
    }

    @Test
    fun phone() = everyPage("phone")

    @Test
    @Config(qualifiers = "w1280dp-h800dp-land-hdpi")
    fun smallTablet() = everyPage("tablet-a9")

    @Test
    @Config(qualifiers = "w1408dp-h880dp-land-hdpi")
    fun tablet() = everyPage("tablet-s10")

    @Test
    @Config(fontScale = 2f)
    fun phoneWithLargestText() = everyPage("phone-largest-text")

    @Test
    @Config(qualifiers = "w792dp-h360dp-land-xhdpi")
    fun phoneOnItsSide() = everyPage("phone-side")

    private fun everyPage(size: String) {
        weekly.ask()
        unlock()
        openInbox()
        picture("397-$size")
        text("Pick a theme").performScrollTo().performClick()
        text("Space").performScrollTo().performClick()
        picture("398-$size")
        text("Use this theme").performScrollTo().performClick()
        picture("399-$size")
        back()
        weekly.ready(leftOut = 1)
        picture("400-$size")
        text("See the items").performScrollTo().performClick()
        picture("401-$size")
        text("Moon Foam Blaster").performScrollTo().performClick()
        picture("402-$size")
        text("Change").performScrollTo().performClick()
        picture("402-change-$size")
        text("Cancel").performScrollTo().performClick()
        text("Deny").performScrollToIfNeeded().performClick()
        text("Approve all 9").performScrollToIfNeeded().performClick()
        picture("403-$size")
    }

    /** On a low screen these buttons are at the end of the page, and else they stay in place. */
    private fun SemanticsNodeInteraction.performScrollToIfNeeded() = apply {
        try {
            performScrollTo()
        } catch (_: AssertionError) {
            assertIsDisplayed()
        }
    }

    @Test
    fun settingsOnAPhone() = settings("phone")

    @Test
    @Config(qualifiers = "w1280dp-h800dp-land-hdpi")
    fun settingsOnATablet() = settings("tablet-a9")

    @Test
    @Config(fontScale = 2f)
    fun settingsInTheLargestText() = settings("phone-largest-text")

    private fun settings(size: String) {
        weekly.ask()
        openSettings()
        picture("404-$size")
        for (row in listOf("Ask me for a theme" to "time", "Parts of the shop" to "parts", "Most a price can be" to "price")) {
            text(row.first).performScrollTo().performClick()
            picture("404-${row.second}-$size", compose.onNode(isDialog()))
            text("Cancel").performClick()
        }
    }
}
