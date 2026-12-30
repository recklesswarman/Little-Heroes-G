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
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTouchWidthIsEqualTo
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import com.littleheroes.core.contract.DayPart
import com.littleheroes.core.data.QuestState
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidNavigator
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.testing.assertReachable
import java.io.File
import kotlinx.coroutines.flow.update
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The room inside the kids' frame on a 1280 by 800 tablet, on its side and upright. */
private const val WIDE = "w1172dp-h776dp-land-mdpi"
private const val TALL = "w800dp-h1160dp-port-mdpi"

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = WIDE)
class MapScreenTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val services = FakeHeroServices()
    private val quests get() = services.kid.quests
    private val opened = mutableListOf<KidPlace>()
    private val nav = object : KidNavigator {
        override fun open(place: KidPlace) {
            opened += place
        }
        override fun back() = Unit
        override fun isReady(area: KidArea) = true
        override fun openParents() = Unit
    }

    private fun show(picture: String? = null) {
        compose.setContent {
            LittleHeroesTheme { Surface(Modifier.fillMaxSize()) { MapScreen(KidScope(services, services.kid.juniper, nav)) } }
        }
        compose.waitForIdle()
        if (picture != null) savePicture(picture)
    }

    private fun savePicture(name: String) {
        compose.assertReachable(name)
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun pick(words: String) {
        compose.onNodeWithContentDescription(words).performClick()
        compose.waitForIdle()
    }

    @Test
    fun wideTablet() = assertMap("map-wide")

    @Test
    @Config(qualifiers = TALL)
    fun tallTablet() = assertMap("map-tall")

    private fun assertMap(picture: String) {
        show(picture)
        compose.onNodeWithText("1 of 6 stops done today").assertIsDisplayed()
        compose.onNodeWithContentDescription("Stop 1: Brush teeth").assertIsDisplayed().assertIsSelected().assertHeightIsAtLeast(48.dp)
        compose.onNodeWithContentDescription("Stop 2: Make the bed, done").assertIsDisplayed()
        compose.onNodeWithContentDescription("Stop 6: Read a story").assertIsDisplayed()
        compose.onNodeWithText("Morning Meadow").assertIsDisplayed()
        compose.onNodeWithText("Start the battle").performClick()
        assertEquals(listOf(KidPlace(KidArea.Brushing, "bedtime_brush")), opened)
    }

    @Test
    fun aStopIsDoneInAnyOrder() {
        show()
        pick("Stop 5: Set the table")
        savePicture("map-picked")
        compose.onNodeWithText("Volcano Forge").assertIsDisplayed()
        compose.onNodeWithText("I did it").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Waiting for a yes").assertIsDisplayed()
        compose.onNodeWithText("2 of 6 stops done today").assertIsDisplayed()
        assertEquals(1, services.calls.count { "set_table" in it })
    }

    @Test
    fun aPhotoIsShownOnTheDailyScreenAndBedtimeHasAStory() {
        show()
        pick("Stop 6: Read a story")
        compose.onNodeWithText("Show a photo").performClick()
        compose.onNodeWithText("Open a story").performClick()
        assertEquals(listOf(KidPlace(KidArea.Quests, "read_story"), KidPlace(KidArea.Stories)), opened)
    }

    @Test
    fun aLongDayHasMorePages() {
        quests.today.value = (1..11).map { quests.quest("chore_$it", "Chore number $it", 5) }
        show("map-long-day")
        compose.onNodeWithContentDescription("Stop 8: Chore number 8").assertIsDisplayed()
        compose.onNodeWithText("More stops").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Stop 11: Chore number 11").assertIsDisplayed()
        compose.onNodeWithContentDescription("Stop 9: Chore number 9").assertIsSelected()
    }

    @Test
    fun aDoneDayAndAFreeDaySaySo() {
        quests.today.update { all -> all.map { it.copy(state = QuestState.Done) } }
        show("map-all-done")
        compose.onNodeWithText("Every stop done. Great job!").assertIsDisplayed()
        quests.today.value = emptyList()
        compose.waitForIdle()
        savePicture("map-free-day")
        compose.onNodeWithText("No stops today. Enjoy your free time!").assertIsDisplayed()
        compose.onAllNodesWithText("I did it").assertCountEquals(0)
    }

    @Test
    @Config(qualifiers = "w360dp-h640dp-port-mdpi", fontScale = 1.5f)
    fun smallScreenWithLargeText() {
        show("map-small-large-text")
        compose.onNodeWithText("Start the battle").performScrollTo().assertIsDisplayed()
    }

    /** The whole island is in sight, each stop can be tapped, and nothing scrolls sideways. */
    private fun assertPhone(picture: String, isOnItsSide: Boolean = false) {
        quests.today.value = (1..8).map { quests.quest("chore_$it", "Chore number $it", 5) }
        show(picture)
        val screen = compose.onRoot().getUnclippedBoundsInRoot()
        for (i in 1..8) {
            val stop = compose.onNodeWithContentDescription("Stop $i: Chore number $i").assertTouchWidthIsEqualTo(48.dp)
            val bounds = stop.getUnclippedBoundsInRoot()
            assertTrue("$i $bounds", bounds.left >= screen.left && bounds.right <= screen.right && bounds.top >= screen.top && bounds.bottom <= screen.bottom)
        }
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.HorizontalScrollAxisRange)).assertCountEquals(0)
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange)).assertCountEquals(1)
        for (i in 1..8) {
            val stop = compose.onNodeWithContentDescription("Stop $i: Chore number $i")
            // Beside the island only the words scroll.
            if (!isOnItsSide) stop.performScrollTo()
            stop.performClick()
            compose.waitForIdle()
            stop.assertIsSelected()
            compose.onNodeWithText("I did it").assertIsDisplayed()
        }
        savePicture("$picture-picked")
    }

    @Test
    @Config(qualifiers = "w360dp-h792dp-port-mdpi")
    fun phone() = assertPhone("map-phone")

    @Test
    @Config(qualifiers = "w411dp-h914dp-port-mdpi")
    fun largerPhone() = assertPhone("map-large-phone")

    @Test
    @Config(qualifiers = "w792dp-h360dp-land-mdpi")
    fun phoneOnItsSide() = assertPhone("map-phone-side", isOnItsSide = true)

    @Test
    @Config(qualifiers = "w360dp-h792dp-port-mdpi")
    fun aLongDayOnAPhone() {
        quests.today.value = (1..11).map { quests.quest("chore_$it", "Chore number $it", 5) }
        show("map-phone-long-day")
        pick("More stops")
        compose.onNodeWithContentDescription("Stop 9: Chore number 9").assertIsSelected()
    }

    @Test
    @Config(qualifiers = "w899dp-h553dp-land-mdpi")
    fun smallTablet() {
        show("map-small-tablet")
        compose.onNodeWithContentDescription("Stop 6: Read a story").assertIsDisplayed()
        compose.onNodeWithText("Start the battle").assertIsDisplayed()
    }

    @Test
    fun stopsKeepTheirOrderAndDistance() {
        val days = listOf(
            listOf(DayPart.Morning),
            DayPart.entries.toList(),
            List(8) { DayPart.Afternoon },
            List(7) { DayPart.Bedtime } + DayPart.Bedtime,
            List(6) { DayPart.Morning } + DayPart.Evening + DayPart.Bedtime,
        )
        for (day in days) {
            val places = placesOnTrail(day)
            assertEquals(day.size, places.size)
            assertTrue("$places", places.all { it in 0.05f..0.96f })
            assertTrue("$places", places.zipWithNext().all { (a, b) -> b - a > 0.12f })
        }
    }
}
