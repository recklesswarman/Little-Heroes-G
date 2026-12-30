package com.littleheroes.feature.pets

import android.graphics.Bitmap
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.KidPets
import com.littleheroes.core.data.KidPetsRepository
import com.littleheroes.core.data.Reason
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.testing.assertReachable
import java.io.File
import java.time.Duration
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

/** The room the pets get inside the kids' frame on a 1280 by 800 tablet, on its side and upright. */
private const val WIDE = "w1172dp-h704dp-land-mdpi"
private const val TALL = "w800dp-h1080dp-port-mdpi"

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = WIDE)
class PetsScreenTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val services = FakeHeroServices()
    private val pets get() = services.kidPets.pets
    private val spoken = mutableListOf<String>()
    private val started = mutableListOf<Pair<String?, Int>>()

    private fun open(services: HeroServices = this.services) {
        compose.activityRule.scenario.onActivity {
            it.setContent {
                LittleHeroesTheme {
                    Surface(Modifier.fillMaxSize()) {
                        PetsScreen(
                            services, "hero_1", { text -> spoken += text }, { move, seconds -> started += move to seconds },
                            Modifier.padding(horizontal = if (isPhoneWindow()) 16.dp else 24.dp, vertical = 12.dp), clock = { this.services.now },
                        )
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun press(text: String) = compose.onAllNodes(hasText(text) and hasClickAction()).onFirst().performClick()

    private fun pick(title: String) {
        compose.onAllNodes(hasScrollToNodeAction()).onFirst().performScrollToNode(hasText(title))
        compose.onAllNodesWithText(title).onFirst().performClick()
    }

    private fun assertShown(text: String) = compose.onAllNodesWithText(text).onFirst().assertIsDisplayed()
    private fun assertGone(text: String) = compose.onAllNodesWithText(text).assertCountEquals(0)
    private fun calls() = services.calls.map { it.split(" ") }

    private fun savePicture(name: String) {
        compose.assertReachable(name)
        // Pictures load on another thread.
        repeat(8) {
            Thread.sleep(60)
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(60))
            compose.waitForIdle()
        }
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        val bitmap = compose.onRoot().captureToImage().asAndroidBitmap()
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun feedingAPet() {
        open()
        assertShown("Hi Juniper! Can I have a bath?")
        compose.onNodeWithContentDescription("Tummy, 60 of 100").assertIsDisplayed()
        savePicture("pets-care-wide")
        press("Feed Rex")
        compose.onNodeWithContentDescription("Tummy, 85 of 100").assertIsDisplayed()
        assertShown("Yum yum! Thank you!")
        press("Feed Rex")
        assertShown("Yum! My tummy is full.")
        pick("Starberry")
        press("Feed Rex")
        assertShown("1 left")
        press("Get 3 for 10")
        assertShown("4 left")
        assertEquals(75L, pets.value.coins)
        pick("Pretzel")
        assertShown("15 more coins to go")
        assertGone("Feed Rex")
    }

    @Test
    fun aBathAndAToy() {
        open()
        press("Bath")
        savePicture("pets-bath-wide")
        press("Scrub")
        assertShown("Bubbles! Scrub more!")
        press("Scrub")
        assertShown("Rex is all clean")
        assertShown("I am all sparkly!")
        assertGone("Scrub")
        press("Toys")
        pick("Moon Rover")
        press("Play")
        assertEquals(listOf("play", "hero_1", "1", "starter_toy_rover"), calls().last())
        savePicture("pets-toys-wide")
    }

    @Test
    fun patsAreSavedTogether() {
        open()
        repeat(3) { press("Pat") }
        assertShown("That feels nice!")
        assertTrue(services.calls.isEmpty())
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(1))
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitUntil(5_000) { services.calls.isNotEmpty() }
        assertEquals(listOf("pat hero_1 1 3"), services.calls)
        press("Tickle")
        press("Whistle")
        assertShown("I heard you! Hop!")
        for (turn in listOf("Turn left", "Turn right")) {
            compose.onNodeWithContentDescription(turn).assertHeightIsAtLeast(48.dp).assertWidthIsAtLeast(48.dp).performClick()
        }
    }

    @Test
    fun threeTapsOpenAnEgg() {
        open()
        press("Magic egg!")
        assertShown("2 taps left")
        press("Magic egg!")
        assertShown("1 tap left")
        savePicture("pets-egg-wide")
        press("Magic egg!")
        assertEquals(listOf("hatch hero_1 egg_1"), services.calls)
        assertShown("Hello! I am Pip!")
        assertGone("Magic egg!")
        press("All pets")
        assertShown("Pip is with you")
        assertShown("Your parents made Pip just for you. Pip loves bubbles.")
    }

    @Test
    fun anEggNeedsAPlaceForItsPet() {
        pets.update { it.copy(hasRoom = false, coins = 300) }
        open()
        press("Magic egg!")
        assertShown("A new friend needs a place to live first. One more place costs 250 coins.")
        press("Make room for 250")
        assertEquals(50L, pets.value.coins)
        press("Tap the egg")
        assertEquals(listOf("buyRoom"), calls().map { it.first() })
    }

    @Test
    fun dressingUp() {
        open()
        press("Dress up")
        compose.onNodeWithText("Head").assertIsDisplayed()
        assertShown("15% stronger in battles")
        assertShown("Rex is wearing it")
        assertShown("Rex wears it")
        savePicture("pets-dress-wide")
        press("Take it off")
        press("Put it on Rex")
        assertShown("Rex is wearing it")
        press("Golden Horn Crown")
        assertShown("155 more coins to go")
        press("Back")
        assertShown("15% faster")
        press("Get it")
        assertShown("Rex is wearing it")
        assertEquals(35L, pets.value.coins)
        assertEquals(listOf("wear", "wear", "buyGear"), calls().map { it.first() })
    }

    @Test
    fun sendingAPetOnATrip() {
        open()
        press("Trips")
        assertShown("Whispering Fern Woods")
        for (words in listOf("61 XP", "20 XP for Rex", "Chance of a rare treasure: 15%. New gear: 11%.")) assertShown(words)
        savePicture("pets-trips-wide")
        press("45 minutes")
        press("Pack a snack for 20% bigger prizes")
        assertShown("Packed")
        press("Crystal Geode Cavern")
        press("Send Rex")
        assertEquals(listOf("send", "hero_1", "1", "geode_cavern", "45", "true"), calls().single().take(6))
        assertShown("Rex is exploring")
        assertShown("45 minutes left")
        assertShown("Finish a quest and Rex comes home 15 minutes sooner.")
        savePicture("pets-trip-away-wide")
        press("Sunfire Summit")
        assertShown("Every pet that can go is away already")
    }

    @Test
    fun aPetComesBackWithPrizes() {
        open()
        press("Trips")
        press("Sparky is back!")
        assertShown("Sparky swam with baby sea turtles across glowing tide pools!")
        assertShown("Treasure found: Luminescent Star Coral.")
        savePicture("pets-postcard-wide")
        press("Open the prizes")
        assertShown("You got 60 coins and a new treasure!")
        assertEquals(145L, pets.value.coins)
        assertGone("Sparky is back!")
    }

    @Test
    fun movesWithACoach() {
        open()
        press("Moves")
        assertShown("3 days in a row")
        assertShown("Today's coach, 25% more XP")
        assertShown("75 XP")
        savePicture("pets-moves-wide")
        press("1 min")
        press("Start")
        press("All 8 in a row")
        press("Spino Stretch")
        assertShown("Done today! It pays again tomorrow.")
        assertGone("80 XP")
        press("Do it again")
        assertEquals(listOf("trex_run" to 60, null to 60, "spinosaurus_stretch" to 60), started)
    }

    @Test
    fun gettingAndPickingPets() {
        pets.update { it.copy(coins = 200) }
        open()
        press("All pets")
        assertShown("20 more coins for active play")
        savePicture("pets-all-wide")
        press("Sparky")
        press("Pick Sparky")
        assertShown("Sparky is with you")
        press("Water")
        assertGone("Raptor")
        press("Dinos")
        press("Raptor")
        press("Get Raptor")
        assertShown("Raptor is with you")
        assertEquals(50L, pets.value.coins)
        press("Stego")
        assertShown("100 more coins to go")
        assertEquals(listOf("pick", "buyPet"), calls().map { it.first() })
    }

    @Test
    fun aNewPetNeedsAPlaceFirst() {
        pets.update { it.copy(hasRoom = false) }
        open()
        press("All pets")
        press("Raptor")
        assertShown("A new friend needs a place to live first. One more place costs 250 coins.")
        assertShown("165 more coins to go")
        savePicture("pets-no-room-wide")
    }

    @Test
    fun theFirstPetIsFree() {
        pets.update { now -> now.copy(eggs = emptyList(), pets = now.pets.map { it.copy(isOwned = false, price = 0) }.take(6), buddy = now.buddy.copy(isOwned = false, price = 0)) }
        open()
        press("All pets")
        press("Leo")
        assertShown("Your first pet is free")
        press("Choose Leo")
        assertShown("Leo is with you")
        assertEquals(listOf("pickFirst hero_1 17"), services.calls)
    }

    @Test
    fun aTryThatMayHaveReachedTheServerKeepsItsId() {
        open()
        pick("Honey crunch")
        services.failWith = Reason.Offline
        press("Get 3 for 15")
        assertShown("No internet right now. Try again in a bit.")
        services.failWith = Reason.Refused
        press("Get 3 for 15")
        assertShown("That didn't work. Your coins are still here.")
        services.failWith = null
        press("Get 3 for 15")
        val ids = calls().map { it.last() }
        assertEquals("the same after no answer, and a new one after a no", listOf(true, false), listOf(ids[0] == ids[1], ids[1] == ids[2]))
        assertEquals(85L - 15, pets.value.coins)
    }

    @Test
    fun aKidWithoutCoinsCantPackASnack() {
        pets.update { it.copy(coins = 4) }
        open()
        press("Trips")
        compose.onNodeWithText("Pack a snack for 20% bigger prizes").performScrollTo().assertIsNotEnabled()
    }

    @Test
    fun hearingAboutSomething() {
        open()
        compose.onNodeWithContentDescription("Hear about Crunchy Orchard Apple").assertHeightIsAtLeast(48.dp).performClick()
        assertEquals(listOf("Crunchy Orchard Apple. Crisp and sweet, picked from the meadow trees."), spoken)
    }

    @Test
    fun petsThatCantComeOutCanBeCalledAgain() {
        var isDown = true
        val repository = object : KidPetsRepository by services.kidPets {
            override fun pets(heroId: String): Flow<KidPets> = flow {
                if (isDown) throw HeroException(Reason.Offline)
                services.kidPets.pets.collect { emit(it) }
            }
        }
        open(object : HeroServices by services {
            override val kidPets = repository
        })
        assertShown("The pets can't come out right now.")
        isDown = false
        press("Try again")
        assertShown("Feed Rex")
    }

    @Test
    @Config(qualifiers = TALL)
    fun theUprightTabletShowsTheSame() {
        open()
        compose.onNodeWithText("Care").assertIsSelected()
        savePicture("pets-care-tall")
        press("Dress up")
        savePicture("pets-dress-tall")
        press("Trips")
        savePicture("pets-trips-tall")
        assertShown("Send Rex")
        press("Moves")
        savePicture("pets-moves-tall")
        press("All pets")
        savePicture("pets-all-tall")
        assertShown("Rex is with you")
    }

    @Test
    @Config(qualifiers = TALL, fontScale = 1.5f)
    fun largeTextKeepsTheButtonInSight() {
        open()
        savePicture("pets-care-tall-large-text")
        compose.onNode(hasText("Feed Rex") and hasClickAction()).assertIsDisplayed().assertHeightIsAtLeast(48.dp)
        press("Trips")
        savePicture("pets-trips-tall-large-text")
        assertShown("Send Rex")
    }

    @Test
    @Config(qualifiers = "w500dp-h800dp-port-mdpi")
    fun aSmallWindowStillWorks() {
        open()
        savePicture("pets-small-window")
        compose.onNode(hasText("Feed Rex") and hasClickAction()).performScrollTo().assertIsDisplayed()
        assertTrue(compose.onAllNodes(hasContentDescription("Turn left")).fetchSemanticsNodes().isNotEmpty())
    }

    /** One page that scrolls up and down, and nothing in it that scrolls by itself or sideways. */
    private fun assertOnePage() {
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.HorizontalScrollAxisRange)).assertCountEquals(0)
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange)).assertCountEquals(1)
    }

    private fun assertPhone(picture: String) {
        open()
        savePicture("$picture-care")
        assertOnePage()
        compose.onNode(hasText("Pat") and hasClickAction()).performScrollTo().assertIsDisplayed()
        // A snack further down brings its panel into sight, and eating it brings back the pet.
        compose.onAllNodesWithText("Starberry").onFirst().performScrollTo().performClick()
        compose.waitForIdle()
        savePicture("$picture-snack")
        compose.onNode(hasText("Feed Rex") and hasClickAction()).assertIsDisplayed().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Care").assertIsDisplayed()
        for ((tab, name) in listOf("Dress up" to "dress", "Trips" to "trips", "Moves" to "moves", "All pets" to "all")) {
            compose.onNode(hasText(tab) and hasClickAction()).performScrollTo().performClick()
            savePicture("$picture-$name")
            assertOnePage()
        }
        compose.onAllNodesWithText("Rex is with you").onFirst().performScrollTo().assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = "w360dp-h792dp-port-mdpi")
    fun aPhoneShowsOnePage() = assertPhone("pets-phone")

    @Test
    @Config(qualifiers = "w411dp-h914dp-port-mdpi")
    fun aLargerPhoneShowsOnePage() = assertPhone("pets-large-phone")

    @Test
    @Config(qualifiers = "w792dp-h360dp-land-mdpi")
    fun aPhoneOnItsSideShowsOnePage() = assertPhone("pets-phone-side")
}
