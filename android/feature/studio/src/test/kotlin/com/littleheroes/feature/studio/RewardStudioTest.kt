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
import com.littleheroes.core.data.GearHelp
import com.littleheroes.core.data.GearPlace
import com.littleheroes.core.data.GoalHabit
import com.littleheroes.core.data.HqPlace
import com.littleheroes.core.data.Painting
import com.littleheroes.core.data.PetNeed
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.StudioLook
import com.littleheroes.core.data.StudioKind
import com.littleheroes.core.data.StudioWay
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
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

    private fun makesGearForTheShop(shape: String) {
        open()
        savePicture("studio-$shape-1-kinds")
        press("Pet gear")
        type("What should it be?", "a glowing visor for fast heroes")
        pick("Make")
        assertTrue("paint a glowing visor for fast heroes" in family.calls)
        savePicture("studio-$shape-2-idea")
        press("Next: how it looks")
        pick("Feet")
        compose.onNodeWithContentDescription("Gold").performScrollTo().performClick()
        pick("Stardust")
        savePicture("studio-$shape-3-look")
        press("Next: details")
        type("Name", "Speedy Visor")
        type("Made by", "Grandma")
        pick("Speed")
        savePicture("studio-$shape-4-details")
        press("Next: give it")
        pick("In the shop, for coins")
        pick("Juniper")
        compose.onNodeWithContentDescription("More: Price").performScrollTo().performClick()
        savePicture("studio-$shape-5-give")
        press("Put it in the shop")
        find("Speedy Visor is in the shop.")
        val made = family.studio.given.single()
        assertEquals(listOf(StudioKind.PetGear, "Speedy Visor", "A glowing visor for fast heroes.", StudioWay.Shop, "hero_1"), listOf(made.kind, made.name, made.story, made.way, made.heroId))
        assertEquals(listOf(GearPlace.Feet, "#fbbf24", "stardust", GearHelp.Speed), listOf(made.place, made.color, made.glow, made.help))
        assertEquals("Woohoo! Rex loves this! Super hero power!", made.voice)
        assertEquals("Grandma", made.madeBy)
        assertNull("it has its own picture", made.lookId)
        assertEquals("the shop's price for pet gear, and one step more", 230L, made.coins)
        assertEquals(10, made.percent)
    }

    @Test
    fun makesGearForTheShopOnAPhone() = makesGearForTheShop("phone")

    @Test
    @Config(qualifiers = "w1280dp-h800dp-land-mdpi")
    fun makesGearForTheShopOnATablet() = makesGearForTheShop("tablet")

    @Test
    fun givesReadyMadeFurnitureAndTriesAgain() {
        val look = StudioLook.all.last { it.kind == StudioKind.Furniture }
        open()
        press("Furniture")
        pick(look.name)
        press("Next: how it looks")
        pick("Rug")
        press("Next: details")
        press("Next: give it")
        family.failWith = Reason.Offline
        press("Give it")
        assertTrue(family.studio.given.isEmpty())
        family.failWith = null
        press("Give it")
        find("${look.name} is on its way to the kids.")
        val made = family.studio.given.single()
        assertEquals(listOf(look.id, look.picture, HqPlace.Rug, StudioWay.Gift, null), listOf(made.lookId, made.picture, made.hqPlace, made.way, made.heroId))
        assertEquals("trying again is the same thing", 1, family.calls.filter { it.startsWith("give ") }.toSet().size)
    }

    @Test
    fun setsAGoalForDaysInARow() {
        open()
        press("Weapon")
        press("Next: details")
        press("Next: give it")
        gone("Which habit?")
        pick("For a habit, days in a row")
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
        press("Next: details")
        type("Name", "Monster Sword")
        type("Rex says", "Zap")
        type("Its story", "It scares spiders away.")
        press("Next: give it")
        find("Kids can't see the word “Monster”. Try another one.")
        find("This is about something you blocked for your kids. Try other words.")
        find("Rex says this out loud, so make it a whole sentence, such as “Ready for an adventure!”")
        type("Name", "Moon Sword")
        gone("Kids can't see the word “Monster”. Try another one.")
    }

    @Test
    fun aPictureThatCantBeMadeLeavesTheReadyMadeOne() {
        family.studio.painting = Painting.Failed
        open()
        press("Weapon")
        type("What should it be?", "a moon sword")
        pick("Make")
        find("The picture couldn't be made. Try again, or pick something ready-made.")
        press("Next: details")
        back()
        find("Make")
        back()
        press("Keep going")
        back()
        press("Stop")
        find("What do you want to make?")
        assertFalse(closed)
        press("Back")
        assertTrue(closed)
    }

    @Test
    fun saysWhenThereAreNoMorePicturesOrNoServer() {
        open()
        press("Weapon")
        type("What should it be?", "a moon sword")
        family.studio.painting = Painting.Limit
        pick("Make")
        find("No more pictures for now. Try again later or tomorrow, or pick something ready-made.")
        family.studio.painting = Painting.Offline
        pick("Make")
        find("Couldn't reach the server. Check your connection and try again.")
    }

    @Test
    fun makesASnack() {
        open()
        press("Pet snack")
        press("Next: details")
        compose.onNodeWithContentDescription("More: Bites in a pack").performScrollTo().performClick()
        compose.onNodeWithContentDescription("Less: Full tummy").performScrollTo().performClick()
        savePicture("studio-snack")
        press("Next: give it")
        press("Give it")
        val made = family.studio.given.single()
        assertEquals(listOf(4, 25, 0, 0), listOf(made.servings, made.tummy, made.energy, made.happy))
        assertEquals("the shop's price for a snack", 30L, made.coins)
        assertTrue(made.id.startsWith("parent_food_"))
    }

    @Test
    fun makesAToy() {
        open()
        press("Pet toy")
        press("Next: details")
        pick("A bit of everything")
        savePicture("studio-toy")
        press("Next: give it")
        press("Give it")
        assertEquals(PetNeed.All, family.studio.given.single().need)
    }

    @Test
    fun sendsAVillainToTheBattle() {
        open()
        press("Villain")
        press("Next: details")
        pick("3 minutes")
        savePicture("studio-villain-1")
        press("Next: give it")
        compose.onNodeWithText("In a gift box", substring = true, ignoreCase = true).assertDoesNotExist()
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
