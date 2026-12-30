package com.littleheroes.feature.studio

import com.littleheroes.core.testing.assertFits
import android.graphics.Bitmap
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import com.littleheroes.core.data.VillainDraft
import com.littleheroes.core.data.GearHelp
import com.littleheroes.core.data.GearPlace
import com.littleheroes.core.data.GoalHabit
import com.littleheroes.core.data.HqPlace
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.Painting
import com.littleheroes.core.data.PetNeed
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.StudioLook
import com.littleheroes.core.data.StudioKind
import com.littleheroes.core.data.StudioWay
import com.littleheroes.core.data.ThingWords
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.kid.readyMadePictures
import com.littleheroes.core.testing.FakeHeroServices
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

private const val PHONE = "w360dp-h792dp-port-xhdpi"

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = PHONE)
class RewardStudioTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val family = FakeHeroServices()

    private var closed = false

    private fun open() {
        compose.setContent { LittleHeroesTheme { Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) { RewardStudioPage(family, { closed = true }) } } }
        compose.waitForIdle()
    }

    private fun shown(text: String) = compose.onNodeWithText(text).assertIsDisplayed()
    private fun gone(text: String) = compose.onNodeWithText(text).assertDoesNotExist()
    private fun press(text: String) = compose.onNodeWithText(text).performClick().also { compose.waitForIdle() }
    private fun tap(name: String) = compose.onNodeWithContentDescription(name).performClick().also { compose.waitForIdle() }

    private fun savePicture(name: String) {
        repeat(8) {
            Thread.sleep(60)
            shadowOf(Looper.getMainLooper()).idle()
            compose.waitForIdle()
        }
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
        compose.assertFits(name)
    }

    private fun find(text: String) = compose.onNodeWithText(text).performScrollTo()
    private fun pick(text: String) = find(text).performClick().also { compose.waitForIdle() }
    private fun type(field: String, text: String) = compose.onNodeWithContentDescription(field).performScrollTo().performTextReplacement(text).also { compose.waitForIdle() }
    private fun back() {
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
    }

    private fun draw(idea: String) {
        type("What should it be?", idea)
        press("Make it")
    }

    private fun makesGearForTheShop(shape: String) {
        open()
        savePicture("studio-$shape-1-kinds")
        press("Pet gear")
        draw("a glowing visor for fast heroes")
        assertTrue("paint a glowing visor for fast heroes" in family.calls)
        find("On ${family.kidPets.pets.value.buddy.name}")
        savePicture("studio-$shape-2-item")
        pick("Change")
        type("Name", "Speedy Visor")
        type("Made by", "Grandma")
        pick("Feet")
        pick("XP")
        pick("Juniper")
        savePicture("studio-$shape-3-change")
        press("Done")
        compose.onNodeWithContentDescription("More: Price").performScrollTo().performClick()
        savePicture("studio-$shape-4-price")
        press("Publish to the shop")
        find("Speedy Visor is in the shop.")
        savePicture("studio-$shape-5-done")
        val made = family.studio.given.single()
        assertEquals(listOf(StudioKind.PetGear, "Speedy Visor", "A glowing visor for fast heroes.", StudioWay.Shop, "hero_1"), listOf(made.kind, made.name, made.story, made.way, made.heroId))
        assertEquals(listOf(GearPlace.Feet, GearHelp.Xp), listOf(made.place, made.help))
        assertEquals("Woohoo! Rex loves this! Super hero power!", made.voice)
        assertEquals("Grandma", made.madeBy)
        assertNull("it has its own picture", made.lookId)
        assertEquals("the shop's price for pet gear, and one step more", 230L, made.coins)
        assertEquals(10, made.percent)
        press("Make another")
        find("New pet gear")
    }

    @Test
    fun makesGearForTheShopOnAPhone() = makesGearForTheShop("phone")

    @Test
    @Config(qualifiers = "w1280dp-h800dp-land-mdpi")
    fun makesGearForTheShopOnATablet() = makesGearForTheShop("tablet")

    @Test
    fun makesHeroGearWithoutAReadyMadeLook() {
        (family.family.kids as MutableStateFlow).value = listOf(Kid("hero_1", "Juniper", readyMadePictures.first { it.name == "Brave Lion Champion" }.url))
        family.studio.said = ThingWords(listOf("Star Sweeper Cape", "Comet Cloak"), "For heroes who tidy at the speed of light.", "Look at me go!")
        open()
        press("Hero gear")
        gone("Ready-made")
        draw("a comet cape")
        find("+8% XP")
        find("On Juniper's hero")
        savePicture("studio-hero-gear")
        pick("Change")
        pick("Comet Cloak")
        press("Done")
        press("Publish to the shop")
        val made = family.studio.given.single()
        assertEquals(listOf(StudioKind.HeroGear, 200L, 8), listOf(made.kind, made.coins, made.percent))
        assertEquals(listOf("Comet Cloak", "For heroes who tidy at the speed of light.", "Look at me go!"), listOf(made.name, made.story, made.voice))
    }

    @Test
    fun makesATrophyFromTheSameTile() {
        open()
        press("Badge or trophy")
        pick("Trophy")
        draw("a golden toothbrush cup")
        find("No bonus, just for the shelf")
        find("On the Hero HQ shelf")
        savePicture("studio-trophy")
        press("Publish to the shop")
        val made = family.studio.given.single()
        assertEquals(listOf(StudioKind.Trophy, 200L), listOf(made.kind, made.coins))
    }

    @Test
    fun goesOnWithAStartedVillain() {
        family.studio.villainDraft.value = VillainDraft("a grumpy sock", List(2) { "/assets/rewards/boots_rocket_jump.svg" })
        open()
        press("Villain")
        find("2 of 4 looks are drawn")
        savePicture("studio-villain-started")
        pick("Go on with it")
        assertTrue("paint a grumpy sock" in family.calls)
    }

    @Test
    fun givesReadyMadeFurnitureAndTriesAgain() {
        val look = StudioLook.all.last { it.kind == StudioKind.Furniture }
        open()
        press("Furniture")
        pick(look.name)
        savePicture("studio-furniture")
        pick("Change")
        pick("Rug")
        press("Done")
        press("Gift")
        family.failWith = Reason.Offline
        press("Send the gift")
        assertTrue(family.studio.given.isEmpty())
        family.failWith = null
        press("Send the gift")
        find("${look.name} is on its way to the kids.")
        val made = family.studio.given.single()
        assertEquals(listOf(look.id, look.picture, HqPlace.Rug, StudioWay.Gift, null), listOf(made.lookId, made.picture, made.hqPlace, made.way, made.heroId))
        assertEquals("trying again is the same thing", 1, family.calls.filter { it.startsWith("give ") }.toSet().size)
    }

    @Test
    fun setsAGoalForDaysInARow() {
        open()
        press("Weapon")
        pick(StudioLook.all.first { it.kind == StudioKind.Weapon }.name)
        // The villain is a large picture, read on another thread.
        Thread.sleep(3000)
        savePicture("studio-weapon-first")
        Thread.sleep(3000)
        savePicture("studio-weapon")
        press("Gift")
        gone("Which habit?")
        pick("For a habit")
        gone("Drink water") // Not one of this family's habits.
        pick("Make the bed")
        repeat(6) { compose.onNodeWithContentDescription("More: Days in a row").performScrollTo().performClick() }
        find("7")
        repeat(2) { compose.onNodeWithContentDescription("Less: Days in a row").performScrollTo().performClick() }
        savePicture("studio-goal")
        press("Set the goal")
        val made = family.studio.given.single()
        assertEquals(listOf(StudioWay.Goal, GoalHabit.MakeBed, 5), listOf(made.way, made.goalHabit, made.goalDays))
        find("${made.name} is a goal now. The days count from now on.")
    }

    @Test
    fun saysWhichWordsKidsCantSee() {
        open()
        press("Weapon")
        pick(StudioLook.all.first { it.kind == StudioKind.Weapon }.name)
        pick("Change")
        type("Name", "Monster Sword")
        type("Rex says", "Zap")
        type("Its story", "It scares spiders away.")
        press("Done")
        find("Kids can't see the word “Monster”. Try another one.")
        find("This is about something you blocked for your kids. Try other words.")
        find("Rex says this out loud, so make it a whole sentence, such as “Ready for an adventure!”")
        type("Name", "Moon Sword")
        gone("Kids can't see the word “Monster”. Try another one.")
    }

    @Test
    fun saysWhyAPictureWasNotMadeAndKeepsTheIdea() {
        open()
        press("Weapon")
        family.studio.painting = Painting.Failed
        draw("a moon sword")
        find("The picture couldn't be made. Try again, or pick something ready-made.")
        family.studio.painting = Painting.Offline
        press("Make it")
        find("Couldn't reach the server. Check your connection and try again.")
        find("a moon sword")
    }

    @Test
    fun offersAReadyMadeOneWhenNoMoreCanBeDrawn() {
        val look = StudioLook.all.first { it.kind == StudioKind.Weapon }
        open()
        press("Weapon")
        family.studio.painting = Painting.Limit
        draw("a moon sword")
        find("No more pictures for now")
        savePicture("studio-limit")
        press("Try again later")
        find("a moon sword")
        press("Make it")
        pick(look.name)
        press("Use this look")
        find("Your new item")
        press("Publish to the shop")
        assertEquals(look.id, family.studio.given.single().lookId)
    }

    @Test
    fun asksBeforeSomethingIsLost() {
        open()
        press("Weapon")
        back()
        find("What do you want to make?")
        press("Weapon")
        draw("a moon sword")
        back()
        press("Keep going")
        find("New picture")
        back()
        press("Stop")
        find("What do you want to make?")
        assertFalse(closed)
        press("Back")
        assertTrue(closed)
    }

    @Test
    fun makesASnack() {
        open()
        press("Pet snack")
        draw("a crunchy apple")
        pick("Change")
        compose.onNodeWithContentDescription("More: Bites in a pack").performScrollTo().performClick()
        compose.onNodeWithContentDescription("Less: Full tummy").performScrollTo().performClick()
        savePicture("studio-snack")
        press("Done")
        press("Gift")
        press("Send the gift")
        val made = family.studio.given.single()
        assertEquals(listOf(4, 25, 0, 0), listOf(made.servings, made.tummy, made.energy, made.happy))
        assertEquals("the shop's price for a snack", 30L, made.coins)
        assertTrue(made.id.startsWith("parent_food_"))
    }

    @Test
    fun makesAToy() {
        open()
        press("Pet toy")
        draw("a bouncy star")
        pick("Change")
        pick("A bit of everything")
        savePicture("studio-toy")
        press("Done")
        press("Gift")
        press("Send the gift")
        assertEquals(PetNeed.All, family.studio.given.single().need)
    }

    @Test
    fun sendsAVillainToTheBattle() {
        open()
        press("Villain")
        val look = "/assets/rewards/boots_rocket_jump.svg"
        family.studio.painting = Painting.Made(look, List(4) { look })
        draw("a grumpy sock")
        find("Its four looks in the battle")
        pick("Change")
        pick("3 minutes")
        savePicture("studio-villain-1")
        press("Done")
        compose.onNodeWithText("Gift").assertDoesNotExist()
        repeat(12) { compose.onNodeWithContentDescription("More: Coins for winning").performScrollTo().performClick() }
        savePicture("studio-villain-2")
        press("Send it to the battle")
        val made = family.studio.given.single()
        assertEquals("120 180", "${made.coins} ${made.seconds}")
        find("${made.name} waits in the brushing battle.")
    }

    @Test
    @Config(qualifiers = PHONE, fontScale = 2f)
    fun makesGearOnAPhoneWithLargestText() = makesGearForTheShop("phone-largest-text")

    @Test
    @Config(qualifiers = WIDE_PHONE)
    fun makesGearOnAWiderPhone() = makesGearForTheShop("phone-wide")
}

private const val WIDE_PHONE = "w411dp-h914dp-xhdpi"
