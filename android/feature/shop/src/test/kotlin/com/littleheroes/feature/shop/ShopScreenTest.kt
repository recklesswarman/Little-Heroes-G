package com.littleheroes.feature.shop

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
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.KidShop
import com.littleheroes.core.data.KidShopRepository
import com.littleheroes.core.data.Reason
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.testing.assertReachable
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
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
import java.io.File
import java.time.Duration


/** The room the shop gets inside the kids' frame on a 1280 by 800 tablet, on its side and upright. */
private const val WIDE = "w1172dp-h692dp-land-mdpi"
private const val TALL = "w800dp-h1080dp-port-mdpi"
private const val PHONE = "w360dp-h792dp-port-mdpi"
private const val PHONE_ON_ITS_SIDE = "w792dp-h360dp-land-mdpi"

/** A tablet of 1340 by 800 dots at 213 dpi, and the edges that the kids' frame and Android take from it. */
private const val SMALL = "w1007dp-h601dp-land-mdpi"
private val smallFrame = Modifier.padding(start = 108.dp, top = 24.dp, bottom = 20.dp)

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = WIDE)
class ShopScreenTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val services = FakeHeroServices()
    private val shop get() = services.kidShop.shop
    private val spoken = mutableListOf<String>()

    private fun open(services: HeroServices = this.services, frame: Modifier = Modifier) {
        compose.activityRule.scenario.onActivity {
            it.setContent {
                LittleHeroesTheme {
                    Surface(Modifier.fillMaxSize().then(frame)) {
                        ShopScreen(services, "hero_1", { text -> spoken += text }, Modifier.padding(horizontal = 24.dp, vertical = 12.dp))
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun press(text: String) = compose.onNode(hasText(text) and hasClickAction()).performClick()

    private fun pick(title: String) {
        compose.onNode(hasScrollToNodeAction() and !hasText("Battle")).performScrollToNode(hasText(title))
        compose.onAllNodesWithText(title).onFirst().performClick()
    }

    private fun assertShown(text: String) = compose.onNodeWithText(text).assertIsDisplayed()

    private fun savePicture(name: String) {
        compose.assertReachable(name)
        // Pictures load on another thread.
        repeat(8) {
            Thread.sleep(60)
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(60))
            compose.waitForIdle()
        }
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        val bitmap = compose.onAllNodes(isRoot()).onLast().captureToImage().asAndroidBitmap()
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun askingForATreat() {
        open()
        assertShown("6 to choose from")
        pick("Pick the movie")
        assertShown("You will have 40 points left.")
        savePicture("shop-treats-wide")
        press("Ask a parent")
        assertShown("Waiting for a yes")
        assertShown("You get your points back if the answer is no.")
        assertTrue(services.calls.single().startsWith("ask hero_1 movie_night_choice "))
        savePicture("shop-treats-waiting-wide")
    }

    @Test
    fun whatIsTooExpensiveStaysInSight() {
        open()
        pick("Bake together")
        assertShown("20 more points to go")
        compose.onAllNodesWithText("Ask a parent").assertCountEquals(0)
        press("Digital items")
        pick("Sky-Captain Goggles")
        assertShown("95 more coins to go")
        savePicture("shop-items-saving-wide")
        pick("Minty Frost Guard Brush")
        assertShown("5 more pet sparks to go")
        compose.onAllNodesWithText("Get it").assertCountEquals(0)
    }

    @Test
    fun buyingAndUsingAnItem() {
        open()
        press("Digital items")
        assertShown("9 to choose from")
        assertShown("You will have 35 coins left.")
        savePicture("shop-items-wide")
        press("Get it")
        assertShown("It's yours!")
        press("Use it")
        assertShown("Ready for battle")
        assertEquals(35L, shop.value.coins)
        assertEquals(listOf("buy hero_1 weapon_hydro_blaster", "use hero_1 weapon_hydro_blaster"), services.calls.map { it.split(" ").take(3).joinToString(" ") })
        savePicture("shop-items-using-wide")
    }

    @Test
    fun snacksCanBeBoughtAgainAndFed() {
        open()
        press("Digital items")
        press("Snacks")
        assertShown("1 to choose from")
        press("Get it")
        assertShown("1 left")
        press("Get more")
        assertShown("2 left")
        press("Feed Rex")
        assertShown("Rex loved it!")
        assertShown("1 left")
        savePicture("shop-snack-wide")
        press("Feed Rex")
        assertShown("Get it")
    }

    @Test
    fun thingsToCollectHaveNothingToPress() {
        open()
        press("Digital items")
        press("Trophies and stickers")
        press("Get it")
        assertShown("It's yours!")
        compose.onNodeWithContentDescription("Hear about Splash Kingdom Bubble Sticker").assertHeightIsAtLeast(48.dp).assertWidthIsAtLeast(48.dp).performClick()
        assertEquals(listOf("Splash Kingdom Bubble Sticker. Sparkling holographic bubble sticker."), spoken)
    }

    @Test
    fun aTryThatMayHaveReachedTheServerKeepsItsId() {
        open()
        press("Digital items")
        services.failWith = Reason.Offline
        press("Get it")
        assertShown("No internet right now. Try again in a bit.")
        services.failWith = null
        press("Get it")
        assertShown("It's yours!")
        val ids = services.calls.map { it.substringAfterLast(' ') }
        assertEquals(2, ids.size)
        assertEquals(ids[0], ids[1])
    }

    @Test
    fun aRefusalCostsNothingAndTheNextTryIsANewOne() {
        open()
        pick("Trip to the park")
        services.failWith = Reason.Refused
        press("Ask a parent")
        assertShown("That didn't work. Your points are still here.")
        press("Ask a parent")
        val ids = services.calls.map { it.substringAfterLast(' ') }
        assertEquals(2, ids.toSet().size)
        assertEquals(140L, shop.value.points)
    }

    @Test
    fun anEmptyShopSaysWhatToDo() {
        shop.update { it.copy(treats = emptyList(), items = emptyList()) }
        open()
        assertShown("No family treats yet")
        press("Digital items")
        assertShown("Nothing here yet")
    }

    @Test
    fun aShopThatCantOpenCanBeTriedAgain() {
        var isDown = true
        val repository = object : KidShopRepository by services.kidShop {
            override fun shop(heroId: String): Flow<KidShop> = flow {
                if (isDown) throw HeroException(Reason.Offline)
                services.kidShop.shop.collect { emit(it) }
            }
        }
        open(object : HeroServices by services {
            override val kidShop = repository
        })
        assertShown("The shop can't open right now.")
        isDown = false
        press("Try again")
        assertShown("Pick the movie")
    }

    @Test
    @Config(qualifiers = TALL)
    fun theUprightTabletShowsTheSame() {
        open()
        compose.onNodeWithText("Family treats").assertIsSelected()
        pick("Pick the movie")
        assertShown("You will have 40 points left.")
        savePicture("shop-treats-tall")
        press("Digital items")
        assertShown("You will have 35 coins left.")
        savePicture("shop-items-tall")
        press("Looks")
        savePicture("shop-looks-tall")
    }

    @Test
    @Config(qualifiers = TALL, fontScale = 1.5f)
    fun largeTextKeepsTheButtonInSight() {
        open()
        savePicture("shop-treats-tall-large-text")
        assertShown("Ask a parent")
        compose.onNode(hasText("Ask a parent") and hasClickAction()).assertHeightIsAtLeast(48.dp)
    }

    private fun assertPhone(picture: String) {
        open()
        assertOnePage()
        savePicture("$picture-treats")
        compose.onAllNodesWithText("Ask a parent").assertCountEquals(0)
        pick("Pick the movie")
        compose.waitForIdle()
        savePicture("$picture-picked")
        assertShown("You will have 40 points left.")
        compose.onNode(hasText("Ask a parent") and hasClickAction()).assertIsDisplayed().assertHeightIsAtLeast(48.dp).performClick()
        assertShown("Waiting for a yes")
    }

    private fun assertItemsOnAPhone(picture: String) {
        open()
        press("Digital items")
        assertOnePage()
        savePicture("$picture-items")
        press("Snacks")
        assertShown("1 to choose from")
        press("All")
        pick("Sky-Captain Goggles")
        assertShown("95 more coins to go")
    }

    /** The page scrolls up and down, and nothing in it scrolls by itself. */
    private fun assertOnePage() {
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.HorizontalScrollAxisRange)).assertCountEquals(0)
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange)).assertCountEquals(1)
    }

    @Test
    @Config(qualifiers = PHONE)
    fun aPhoneOpensATreatFromBelow() = assertPhone("shop-phone")

    @Test
    @Config(qualifiers = PHONE)
    fun aPhoneOpensAnItemFromBelow() = assertItemsOnAPhone("shop-phone")

    @Test
    @Config(qualifiers = "w411dp-h914dp-port-mdpi")
    fun aLargerPhoneOpensATreatFromBelow() = assertPhone("shop-large-phone")

    @Test
    @Config(qualifiers = PHONE_ON_ITS_SIDE)
    fun aPhoneOnItsSideOpensATreatFromBelow() = assertPhone("shop-phone-side")

    @Test
    @Config(qualifiers = PHONE_ON_ITS_SIDE)
    fun aPhoneOnItsSideOpensAnItemFromBelow() = assertItemsOnAPhone("shop-phone-side")

    @Test
    @Config(qualifiers = PHONE)
    fun aTapBesideThePanelClosesIt() {
        open()
        pick("Pick the movie")
        assertShown("Ask a parent")
        compose.onNodeWithContentDescription("Close sheet").performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()
        compose.onAllNodesWithText("Ask a parent").assertCountEquals(0)
        assertShown("6 to choose from")
    }

    @Test
    @Config(qualifiers = SMALL)
    fun aSmallTabletShowsEveryFilterAndThePrice() {
        open(frame = smallFrame)
        savePicture("shop-small-tablet-treats")
        compose.onNode(hasText("Ask a parent") and hasClickAction()).assertIsDisplayed()
        press("Digital items")
        savePicture("shop-small-tablet-items")
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.HorizontalScrollAxisRange)).assertCountEquals(0)
        val button = compose.onNode(hasText("Get it") and hasClickAction()).assertIsDisplayed().getUnclippedBoundsInRoot()
        for (filter in listOf("All", "Battle", "Hero and pet", "Snacks", "Trophies and stickers", "Looks")) {
            val pill = compose.onNode(hasText(filter) and hasClickAction()).assertIsDisplayed().getUnclippedBoundsInRoot()
            assertTrue("$filter $pill", pill.right <= button.left)
        }
    }
}
