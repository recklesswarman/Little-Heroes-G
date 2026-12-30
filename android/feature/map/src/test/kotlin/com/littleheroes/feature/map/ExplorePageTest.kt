package com.littleheroes.feature.map

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.IslandPlace
import com.littleheroes.core.data.IslandToy
import com.littleheroes.core.data.PlaceKind
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.Recorded
import com.littleheroes.core.data.Season
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidNavigator
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.testing.assertReachable
import java.io.File
import kotlin.math.abs
import kotlinx.coroutines.flow.update
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = "w1172dp-h776dp-land-mdpi")
class ExplorePageTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val services = FakeHeroServices()
    private val island get() = services.kid.island
    private val nav = object : KidNavigator {
        override fun open(place: KidPlace) = Unit
        override fun back() = Unit
        override fun isReady(area: KidArea) = true
        override fun openParents() = Unit
    }

    private fun show(picture: String? = null) {
        compose.setContent {
            LittleHeroesTheme { Surface(Modifier.fillMaxSize()) { MapScreen(KidScope(services, services.kid.juniper, nav)) } }
        }
        tap("Explore")
        if (picture != null) savePicture(picture)
    }

    private fun savePicture(name: String) {
        compose.assertReachable(name)
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun tap(text: String) {
        compose.onNodeWithText(text).performClick()
        compose.waitForIdle()
    }

    private fun pick(words: String) {
        compose.onNodeWithContentDescription(words).performClick()
        compose.waitForIdle()
    }

    @Test
    fun wideTablet() = assertExplore("explore-wide")

    @Test
    @Config(qualifiers = "w800dp-h1160dp-port-mdpi")
    fun tallTablet() = assertExplore("explore-tall")

    private fun assertExplore(picture: String) {
        show(picture)
        compose.onNodeWithText("1 of 4 secrets found").assertIsDisplayed()
        // The names stay secret until they are found.
        compose.onAllNodesWithContentDescription("A secret place").assertCountEquals(3)
        compose.onAllNodesWithContentDescription("A secret place").onFirst().assertIsSelected().assertHeightIsAtLeast(48.dp)
        compose.onAllNodesWithText("Mermaid Waterfall Grotto").assertCountEquals(0)
        compose.onNodeWithText("Something is hiding").assertIsDisplayed()
        compose.onNodeWithText("Tap the rushing curtain of the lagoon waterfall!").assertIsDisplayed()
        compose.onNodeWithContentDescription("Ancient Golden Apple Tree").assertIsDisplayed()
        compose.onNodeWithText("Look closer").assertIsDisplayed()
    }

    @Test
    fun aSecretIsFoundOnce() {
        services.kid.activities.answer = Recorded.Saved(coins = 45, sparks = 20)
        show()
        tap("Look closer")
        savePicture("explore-found")
        compose.onNodeWithText("Mermaid Waterfall Grotto").assertIsDisplayed()
        compose.onNodeWithText("Splish! A secret cave behind the waterfall!").assertIsDisplayed()
        compose.onNodeWithText("You got 45 coins!").assertIsDisplayed()
        compose.onNodeWithText("23 gold points are waiting for a yes.").assertIsDisplayed()
        compose.onNodeWithText("2 of 4 secrets found").assertIsDisplayed()
        compose.onAllNodesWithText("Look closer").assertCountEquals(0)
    }

    @Test
    fun aFindWithoutAConnectionPromisesNothingYet() {
        services.kid.online.value = false
        show()
        tap("Look closer")
        compose.onNodeWithText("Found! Your coins come when the tablet is online.").assertIsDisplayed()
        compose.onAllNodesWithText("gold points", substring = true).assertCountEquals(0)
    }

    @Test
    fun aRefusedFindCanBeTriedAgain() {
        island.error = HeroException(Reason.Unknown)
        show()
        tap("Look closer")
        compose.onNodeWithText("That didn't work. Try again in a moment, or ask a parent.").assertIsDisplayed()
        compose.onNodeWithText("Something is hiding").assertIsDisplayed()
        island.error = null
        tap("Look closer")
        compose.onNodeWithText("Mermaid Waterfall Grotto").assertIsDisplayed()
    }

    @Test
    fun aChestOpensAfterEnoughGoodDays() {
        show()
        pick("Big surprise")
        savePicture("explore-chest")
        compose.onNodeWithText("2 more good days in a row and it opens. Keep going!").assertIsDisplayed()
        compose.onAllNodesWithText("Open it").assertCountEquals(0)
        pick("Movie night box")
        compose.onNodeWithText("It opens after 3 good days in a row, and you have 5!").assertIsDisplayed()
        tap("Open it")
        compose.onNodeWithText("You did it! Great job keeping your good days going.").assertIsDisplayed()
    }

    @Test
    fun aLandmarkSaysWhatTheParentWrote() {
        show()
        pick("Pancake Cabin")
        compose.onNodeWithText("From your parent").assertIsDisplayed()
        tap("Look inside")
        compose.onNodeWithText("Come in! You make mornings better.").assertIsDisplayed()
    }

    @Test
    fun toysCount() {
        show()
        pick("Snack tree")
        compose.onNodeWithText("7 apples picked").assertIsDisplayed()
        tap("Shake it")
        savePicture("explore-toy")
        compose.onNodeWithText("8 apples picked").assertIsDisplayed()
        assertTrue("play Tree" in services.calls)
    }

    @Test
    fun theSeasonChangesAndTheLullabyMakesItNight() {
        show()
        pick("Season: Winter")
        compose.onNodeWithText("Spring").assertIsDisplayed()
        assertTrue("season Spring" in services.calls)
        tap("Lullaby")
        savePicture("explore-spring-night")
        tap("Stop song")
        compose.onNodeWithText("Lullaby").assertIsDisplayed()
    }

    @Test
    fun autumnHasLeaves() {
        island.island.update { it.copy(season = Season.Autumn) }
        show("explore-autumn")
    }

    private fun assertPhone(picture: String) {
        show(picture)
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.HorizontalScrollAxisRange)).assertCountEquals(0)
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange)).assertCountEquals(1)
        compose.onNodeWithText("Look closer").performScrollTo().assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = "w360dp-h792dp-port-mdpi")
    fun phone() = assertPhone("explore-phone")

    @Test
    @Config(qualifiers = "w792dp-h360dp-land-mdpi")
    fun phoneOnItsSide() = assertPhone("explore-phone-side")

    @Test
    @Config(qualifiers = "w360dp-h640dp-port-mdpi", fontScale = 1.5f)
    fun smallScreenWithLargeText() {
        show("explore-small-large-text")
        compose.onNodeWithText("Look closer").performScrollTo().assertIsDisplayed()
    }

    @Test
    fun giftsMoveAsideForEachOther() {
        val secrets = listOf("shrine_orchard", "shrine_waterfall", "shrine_anvil", "shrine_rabbit_burrow").map { gift(it, PlaceKind.Secret, 0f, 0f) }
        val gifts = (1..12).map { gift("gift_$it", PlaceKind.Chest, -26f, -12f) } + gift("far", PlaceKind.Landmark, 400f, -900f)
        val spots = spotsFor(secrets + gifts)
        assertEquals(17, spots.size)
        assertEquals(Offset(182f, 384f), spots[secrets[0]])
        val all = (spots.values + toySpots.values).toList()
        for (a in all.indices) for (b in 0 until a) assertTrue("${all[a]} ${all[b]}", (all[a] - all[b]).getDistance() >= ROOM - 0.01f)
    }

    private fun gift(id: String, kind: PlaceKind, east: Float, north: Float) = IslandPlace(id, kind, id, "", "", 10, 5, 5, false, east, north)

    @Test
    fun theSongIsSoftAndGoesRoundWithoutAClick() {
        val song = hum(listOf(261.63, 392.0, 523.25))
        assertTrue(song.any { abs(it.toInt()) > 5_000 })
        val steps = (song.toList() + song.first()).zipWithNext { a, b -> abs(a - b) }
        assertTrue("${steps.max()}", steps.max() < 2_500)
        assertEquals(3, IslandToy.entries.size)
    }
}
