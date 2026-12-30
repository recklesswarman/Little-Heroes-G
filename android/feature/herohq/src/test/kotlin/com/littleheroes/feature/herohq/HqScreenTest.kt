package com.littleheroes.feature.herohq

import android.graphics.Bitmap
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.KidHq
import com.littleheroes.core.data.KidHqRepository
import com.littleheroes.core.data.Reason
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.testing.assertReachable
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.time.Duration

/** The room Hero HQ gets beside or above the kids' bar on a 1280 by 800 tablet, on its side and upright. */
private const val WIDE = "w1172dp-h800dp-land-mdpi"
private const val TALL = "w800dp-h1180dp-port-mdpi"

/** A tablet of 1340 by 800 dots at 213 dpi, and the edges that the kids' frame and Android take from it. */
private const val SMALL = "w1007dp-h601dp-land-mdpi"
private val smallFrame = Modifier.padding(start = 108.dp, top = 24.dp, bottom = 20.dp)

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = WIDE)
class HqScreenTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val services = FakeHeroServices()
    private val hq get() = services.kidHq.hq
    private val spoken = mutableListOf<String>()
    private val exits = mutableListOf<HqExit>()

    private fun open(services: HeroServices = this.services, frame: Modifier = Modifier) {
        compose.activityRule.scenario.onActivity {
            it.setContent {
                LittleHeroesTheme {
                    Surface(Modifier.fillMaxSize().then(frame)) {
                        HqScreen(services, "hero_1", { text -> spoken += text }, { exit -> exits += exit }, Modifier.padding(horizontal = 24.dp, vertical = 20.dp))
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun press(text: String) = compose.onAllNodes(hasText(text) and hasClickAction()).onLast().performClick()
    private fun touch(words: String) = compose.onNodeWithContentDescription(words).performClick()

    private fun pick(title: String) {
        compose.onAllNodes(hasScrollToNodeAction()).onLast().performScrollToNode(hasText(title))
        compose.onAllNodesWithText(title).onFirst().performClick()
    }

    private fun assertShown(text: String) = compose.onAllNodesWithText(text).onFirst().assertIsDisplayed()
    private fun assertGone(text: String) = compose.onAllNodesWithText(text).assertCountEquals(0)
    private fun calls() = services.calls.map { it.split(" ") }

    private fun savePicture(name: String, isWindow: Boolean = false) {
        compose.assertReachable(name)
        // Pictures load on another thread.
        repeat(8) {
            Thread.sleep(60)
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(60))
            compose.waitForIdle()
        }
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        val bitmap = compose.onNode(if (isWindow) isDialog() else isRoot()).captureToImage().asAndroidBitmap()
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun playingInTheRoom() {
        open()
        assertShown("Welcome to your Hero HQ, Juniper!")
        savePicture("hq-home-wide")
        touch("Dino Leaf Canopy Bed, take a nap")
        assertShown("Zzz\u2026 power nap!")
        assertShown("+17 XP")
        savePicture("hq-nap-wide")
        touch("Hug Rex")
        assertShown("Hehehe, hugs! You are my best friend!")
        assertGone("+17 XP")
        assertEquals(listOf("rest", "hero_1", "1", "dino_leaf_canopy"), calls().single().take(4))
    }

    @Test
    fun restingIsStillFunWhenItPaidEnough() {
        services.kidHq.restPays = false
        open()
        touch("Cozy Superhero Beanbag, play with Rex")
        assertShown("Ahh, so comfy!")
        assertGone("+17 XP")
    }

    @Test
    fun lightsAndMissions() {
        open()
        press("Night lights")
        assertShown("Night night, Juniper!")
        savePicture("hq-night-wide")
        touch("Cosmic Starlight Projector, change the lights")
        assertShown("Night lights")
        touch("Hero Mission Desk, see my missions")
        assertShown("Great work, Juniper! Every day makes you stronger.")
        savePicture("hq-missions-wide")
        touch("Close my missions")
        assertGone("My missions")
    }

    @Test
    fun decorating() {
        open()
        press("Decorate")
        assertShown("or earn 3 learning stars")
        savePicture("hq-decorate-wide")
        press("Pearl Oyster Shell Bed")
        press("Galactic Cryo-Pod")
        press("Cozy Bunk Bed")
        press("Get it")
        assertEquals(listOf("place", "take", "buyFurniture"), calls().map { it.first() })
        assertEquals(15L, hq.value.coins)
        press("Pet spots")
        press("Levitating Velvet Pillow")
        assertShown("Win it for free: win 1 math game.")
        assertShown("You need 125 more coins.")
        savePicture("hq-buy-wide", isWindow = true)
        press("Earn coins")
        assertEquals(listOf<HqExit>(HqExit.Quests), exits)
        press("Rooms")
        savePicture("hq-rooms-wide")
        press("Wizard Spire")
        assertEquals("wizard_spire", hq.value.roomId)
    }

    @Test
    fun aRefusalSaysSoAndCostsNothing() {
        open()
        press("Decorate")
        press("Cozy Bunk Bed")
        services.failWith = Reason.Refused
        press("Get it")
        assertShown("That didn't work. Your coins are still here.")
        services.failWith = Reason.Offline
        press("Get it")
        assertShown("No internet right now. Try again in a bit.")
        services.failWith = null
        press("Get it")
        val ids = calls().map { it.last() }
        assertEquals("the same after no answer, and a new one after a no", listOf(false, true), listOf(ids[0] == ids[1], ids[1] == ids[2]))
        assertEquals(15L, hq.value.coins)
    }

    @Test
    fun puttingATrophyOnTheShelf() {
        open()
        touch("Put a trophy here")
        assertShown("Pick something for spot 4 on your shelf.")
        savePicture("hq-trophies-wide")
        press("Family Champion Shield")
        assertShown("Welcome to your Hero HQ, Juniper!")
        assertEquals("trophy_chore_shield", hq.value.shelf[3])
        touch("Golden Candy Crown")
        assertShown("You cleaned up the Sugar Bandit")
        savePicture("hq-trophy-wide", isWindow = true)
        touch("Hear what Rex says")
        assertEquals(listOf("You washed away all that sticky caramel! Now the Sugar Bandit is a minty buddy!"), spoken)
        touch("Shelf spot 1")
        assertEquals(listOf("trophy_sugar_bandit", null, "trophy_habit_flame", "trophy_chore_shield"), hq.value.shelf)
    }

    @Test
    fun puttingSomethingFromTheShopOnTheShelf() {
        open()
        touch("Put a trophy here")
        press("From the shop")
        assertShown("Pick something for spot 4 on your shelf.")
        savePicture("hq-from-the-shop-wide")
        press("Splash Kingdom Bubble Sticker")
        assertShown("Welcome to your Hero HQ, Juniper!")
        assertEquals("aqua_bubble_sticker", hq.value.shelf[3])
        touch("Splash Kingdom Bubble Sticker")
        assertShown("You got it in the shop")
    }

    @Test
    fun treasuresBadgesAndVillains() {
        open()
        press("Trophy room")
        assertShown("You brushed 4 days in a row")
        press("Treasures")
        assertShown("You found 1 of 4 treasures. Your pets bring them home from trips.")
        savePicture("hq-treasures-wide")
        press("Pet trips")
        press("Badges")
        assertShown("You did it")
        savePicture("hq-badges-wide")
        press("Villains")
        assertShown("Cleaned twice, best 9.4 seconds")
        savePicture("hq-villains-wide")
        touch("Battle the Cavity Knight")
        assertEquals(listOf(HqExit.PetTrips, HqExit.Battle("cavity_knight")), exits)
        touch("Back to Hero HQ")
        assertShown("Hero HQ")
        touch("Back to quests")
        assertEquals(HqExit.Quests, exits.last())
    }

    @Test
    fun battleGear() {
        open()
        press("Battle gear")
        assertShown("Ready for battle")
        savePicture("hq-gear-wide")
        touch("Hear about Turbo Hydro Blaster")
        assertEquals(listOf("Turbo Hydro Blaster. It splashes the sugar bugs away."), spoken)
        press("Turbo Hydro Blaster")
        press("Get it")
        assertEquals(listOf("buy", "use"), calls().map { it.first() })
    }

    @Test
    fun theBackButtonGoesHomeFirst() {
        open()
        press("Decorate")
        compose.waitForIdle()
        compose.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        assertShown("Hero HQ")
        touch("Mask, Level 2")
        assertEquals(listOf<HqExit>(HqExit.DressUp), exits)
    }

    @Test
    fun aRoomThatCantOpenCanBeTriedAgain() {
        var isDown = true
        val repository = object : KidHqRepository by services.kidHq {
            override fun hq(heroId: String): Flow<KidHq> = flow {
                if (isDown) throw HeroException(Reason.Offline)
                services.kidHq.hq.collect { emit(it) }
            }
        }
        open(object : HeroServices by services {
            override val kidHq = repository
        })
        assertShown("Your room can't open right now.")
        isDown = false
        press("Try again")
        assertShown("Decorate")
    }

    @Test
    @Config(qualifiers = TALL)
    fun theUprightTabletShowsTheSame() {
        open()
        savePicture("hq-home-tall")
        press("Decorate")
        savePicture("hq-decorate-tall")
        touch("Back to Hero HQ")
        press("Trophy room")
        savePicture("hq-trophies-tall")
        press("Villains")
        savePicture("hq-villains-tall")
        assertShown("Battle again")
    }

    @Test
    @Config(qualifiers = TALL, fontScale = 1.5f)
    fun largeTextStillFits() {
        open()
        savePicture("hq-home-tall-large-text")
        assertShown("Trophy room")
        press("Decorate")
        savePicture("hq-decorate-tall-large-text")
        press("Cozy Bunk Bed")
        assertShown("Get it")
    }

    private fun assertOnePage() {
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.HorizontalScrollAxisRange)).assertCountEquals(0)
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange)).assertCountEquals(1)
    }

    private fun assertNoWindow() {
        compose.waitForIdle()
        compose.onAllNodes(isDialog()).assertCountEquals(0)
    }

    private fun assertFits(shape: String) {
        open()
        assertShown("Welcome to your Hero HQ, Juniper!")
        savePicture("hq-home-$shape")
        assertOnePage()
        compose.onNodeWithContentDescription("Armor, None yet").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Battle gear").performScrollTo().assertIsDisplayed()
        savePicture("hq-home-$shape-end")
        press("Decorate")
        savePicture("hq-decorate-$shape")
        assertOnePage()
        pick("Cozy Bunk Bed")
        compose.onAllNodes(hasText("Get it") and hasClickAction()).onLast().assertIsDisplayed()
        savePicture("hq-buy-$shape", isWindow = true)
        compose.onNodeWithText("Not now").performScrollTo().performClick()
        assertNoWindow()
        touch("Back to Hero HQ")
        compose.onNodeWithText("Trophy room").performScrollTo().performClick()
        savePicture("hq-trophies-$shape")
        assertOnePage()
        pick("Golden Candy Crown")
        savePicture("hq-trophy-$shape", isWindow = true)
        for (i in 1..4) compose.onNodeWithContentDescription("Shelf spot $i").performScrollTo().assertIsDisplayed()
        // Low windows scroll, and the shelf spots stand below this button.
        compose.onNodeWithContentDescription("Close").performScrollTo().performClick()
        assertNoWindow()
        touch("Back to Hero HQ")
        compose.onNodeWithText("Battle gear").performScrollTo().performClick()
        savePicture("hq-gear-$shape")
        assertOnePage()
    }

    @Test
    @Config(qualifiers = "w360dp-h792dp-port-mdpi")
    fun aPhoneShowsOnePage() = assertFits("phone")

    @Test
    @Config(qualifiers = "w411dp-h914dp-port-mdpi")
    fun aLargerPhoneShowsOnePage() = assertFits("large-phone")

    @Test
    @Config(qualifiers = "w792dp-h360dp-land-mdpi")
    fun aPhoneOnItsSideShowsOnePage() = assertFits("phone-side")

    private fun assertWholeWords(text: String) {
        val layouts = mutableListOf<TextLayoutResult>()
        val node = compose.onNodeWithText(text, useUnmergedTree = true).assertIsDisplayed()
        node.performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(layouts) }
        val layout = layouts.single()
        for (line in 1 until layout.lineCount) assertEquals("$text, line $line", ' ', text[layout.getLineStart(line) - 1])
    }

    @Test
    @Config(qualifiers = SMALL)
    fun aSmallTabletKeepsWordsWholeAndTheBubbleOffThePet() {
        open(frame = smallFrame)
        savePicture("hq-small-tablet")
        for (words in listOf("Trophy room", "Trophies and badges", "Battle gear", "Mask", "Cape", "Armor", "Boots")) assertWholeWords(words)
        val bubble = compose.onNodeWithText("Welcome to your", substring = true).getUnclippedBoundsInRoot()
        val pet = compose.onNodeWithContentDescription("Hug Rex").getUnclippedBoundsInRoot()
        assertTrue("$bubble $pet", bubble.right <= pet.left || bubble.bottom <= pet.top)
    }
}
