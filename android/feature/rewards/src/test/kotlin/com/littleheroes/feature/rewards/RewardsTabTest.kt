package com.littleheroes.feature.rewards

import com.littleheroes.core.testing.assertFits
import android.graphics.Bitmap
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertTouchHeightIsEqualTo
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.lifecycle.Lifecycle
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.FamilyReward
import com.littleheroes.core.data.GearBonus
import com.littleheroes.core.data.GearBonusKind
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.ShopItem
import com.littleheroes.core.data.ShopItemKind
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.time.Duration

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = PHONE)
class RewardsTabTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val services = FakeHeroServices()
    private val rewards = services.rewards.rewards as MutableStateFlow
    private val shopItems = services.rewards.shopItems as MutableStateFlow
    private var isOpen by mutableStateOf(true)

    private fun show(services: HeroServices = this.services) = compose.activityRule.scenario.onActivity { it.show(services) }

    private fun ComponentActivity.show(services: HeroServices) = setContent {
        LittleHeroesTheme { Surface(Modifier.fillMaxSize()) { if (isOpen) RewardsTab(services) } }
    }

    private fun press(label: String) = compose.onNodeWithContentDescription(label).performClick()

    private fun letPass(ms: Long) {
        compose.waitForIdle()
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms))
        compose.waitForIdle()
    }

    private fun pressBack() {
        compose.waitForIdle()
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
    }

    @Test
    fun priceButtonsNameTheItemAndThePrice() {
        show()
        press("Raise the price of Movie night, now 50 gold points")
        press("Raise the price of Movie night, now 55 gold points")
        press("Lower the price of Movie night, now 60 gold points")
        assertEquals(emptyList<String>(), services.calls)
        letPass(1_000)
        assertEquals(listOf("setRewardCost r1 55"), services.calls)

        compose.onNodeWithText("Digital shop").performClick().assertIsSelected()
        press("Lower the price of Star cape, now 40 coins")
        letPass(1_000)
        assertEquals("setShopItemCost g1 35", services.calls.last())
    }

    @Test
    fun aTypedPriceIsSavedWhenTheAppIsLeftAndSaysSo() {
        show()
        compose.onNodeWithText("Movie night").performClick()
        compose.onNodeWithText("50").performTextReplacement("80")
        compose.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        letPass(100)
        assertEquals(listOf("setRewardCost r1 80"), services.calls)
        compose.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        compose.onNodeWithText("Saved").assertIsDisplayed()
    }

    @Test
    fun aPriceOfOneCannotGoLower() {
        rewards.value = listOf(FamilyReward("r1", "Hug", 1, "Treat", "", ""))
        show()
        compose.onNodeWithContentDescription("Lower the price of Hug, now 1 gold point").assertIsNotEnabled()
    }

    @Test
    fun leavingTheTabSavesAtOnce() {
        show()
        press("Raise the price of Movie night, now 50 gold points")
        isOpen = false
        compose.waitForIdle()
        assertEquals(listOf("setRewardCost r1 55"), services.calls)
    }

    @Test
    fun turningThePhoneSavesAtOnce() {
        show()
        press("Raise the price of Movie night, now 50 gold points")
        compose.activityRule.scenario.recreate()
        assertEquals(listOf("setRewardCost r1 55"), services.calls)
    }

    @Test
    fun aFailedSaveSaysWhy() {
        services.failWith = Reason.Offline
        show()
        press("Raise the price of Movie night, now 50 gold points")
        letPass(1_000)
        compose.onNodeWithText("Price not changed. There’s no connection. Try again in a moment.").assertIsDisplayed()
        compose.onNodeWithContentDescription("Raise the price of Movie night, now 50 gold points").assertIsDisplayed()
        savePicture("price-failed")
    }

    @Test
    fun anExactPriceCanBeTyped() {
        show()
        press("Type a price for Movie night, now 50 gold points")
        compose.onNodeWithText("Pick the film.").assertIsDisplayed()
        compose.onNode(hasSetTextAction()).performScrollTo().performTextReplacement("0")
        compose.onNodeWithText("Done").performClick()
        compose.onNodeWithText("Use a whole number from 1 to 100,000.").assertIsDisplayed()
        savePicture("item-wrong-price")
        compose.onNode(hasSetTextAction()).performScrollTo().performTextReplacement("73")
        compose.onNodeWithText("Done").performClick()
        compose.onNodeWithContentDescription("Type a price for Movie night, now 73 gold points").assertIsDisplayed()
        assertEquals(listOf("setRewardCost r1 73"), services.calls)
    }

    @Test
    fun goingBackKeepsATypedPrice() {
        show()
        press("Type a price for Movie night, now 50 gold points")
        compose.onNode(hasSetTextAction()).performScrollTo().performTextReplacement("73")
        pressBack()
        assertEquals(listOf("setRewardCost r1 73"), services.calls)
        compose.onNodeWithText("Movie night").assertIsDisplayed()
    }

    @Test
    fun removingNamesTheRewardFirst() {
        show()
        compose.onNodeWithText("Movie night").performClick()
        compose.onNodeWithText("Remove reward").performClick()
        compose.onNodeWithText("Remove Movie night?").assertIsDisplayed()
        compose.onNodeWithText("Keep it").performClick()
        assertEquals(emptyList<String>(), services.calls)

        compose.onNodeWithText("Remove reward").performClick()
        compose.onNodeWithText("Remove").performClick()
        compose.onNodeWithText("Movie night was removed").assertIsDisplayed()
        compose.onNodeWithText("Trip to the park").assertIsDisplayed()
        assertEquals(listOf("removeReward r1"), services.calls)
    }

    @Test
    fun aShopItemCannotBeRemoved() {
        show()
        compose.onNodeWithText("Digital shop").performClick()
        compose.onNodeWithText("Star cape").performClick()
        compose.onNodeWithText("Price in coins").assertIsDisplayed()
        compose.onNodeWithText("Remove reward").assertDoesNotExist()
    }

    @Test
    fun aRewardCanBeAdded() {
        show()
        compose.onNodeWithText("Add a reward").performClick()
        addButton().performScrollTo().performClick()
        compose.onNodeWithText("Type a name first.").assertIsDisplayed()
        savePicture("add-check")

        compose.onNode(hasSetTextAction() and hasText("Name")).performTextReplacement("Zoo day")
        compose.onNodeWithText("Otis").performScrollTo().performClick().assertIsSelected()
        compose.onNodeWithText("Outing").performScrollTo().performClick()
        compose.onNodeWithContentDescription("Park").performScrollTo().performClick().assertIsSelected()
        compose.activityRule.scenario.recreate()
        show()
        compose.onNode(hasSetTextAction() and hasText("Name")).assertTextContains("Zoo day")
        compose.onNodeWithText("Otis").assertIsSelected()
        savePicture("add-filled")

        addButton().performScrollTo().performClick()
        compose.onNodeWithText("Zoo day was added").assertIsDisplayed()
        assertEquals(setOf("hero_2"), rewards.value.last().heroIds)
        assertEquals(1, services.calls.size)
        savePicture("added")
    }

    @Test
    fun aFailedAddKeepsTheForm() {
        show()
        compose.onNodeWithText("Add a reward").performClick()
        compose.onNode(hasSetTextAction() and hasText("Name")).performTextReplacement("Zoo day")
        services.failWith = Reason.Refused
        addButton().performScrollTo().performClick()
        compose.onNodeWithText("The server said no").performScrollTo().assertIsDisplayed()
        compose.onNode(hasSetTextAction() and hasText("Name")).assertTextContains("Zoo day")
    }

    @Test
    fun leavingAFilledFormAsksFirst() {
        show()
        compose.onNodeWithText("Add a reward").performClick()
        pressBack()
        compose.onNodeWithText("Real-life").assertIsDisplayed()

        compose.onNodeWithText("Add a reward").performClick()
        compose.onNode(hasSetTextAction() and hasText("Name")).performTextReplacement("Zoo day")
        pressBack()
        compose.onNodeWithText("Keep editing").performClick()
        compose.onNode(hasSetTextAction() and hasText("Name")).assertTextContains("Zoo day")
        pressBack()
        compose.onNodeWithText("Leave").performClick()
        compose.onNodeWithText("Real-life").assertIsDisplayed()
        assertEquals(emptyList<String>(), services.calls)
    }

    @Test
    fun theShopCanBeSearchedAndFiltered() {
        show()
        compose.onNodeWithText("Digital shop").performClick()
        val search = hasSetTextAction() and hasText("Search the shop")
        compose.onNode(search).performTextInput("cape")
        compose.onNodeWithText("1 item found").assertIsDisplayed()
        compose.onNodeWithText("Ocean theme").assertDoesNotExist()
        compose.onNodeWithText("Star cape").performClick()
        pressBack()
        compose.onNodeWithText("Ocean theme").assertDoesNotExist()

        compose.onNodeWithText("Profile themes (1)").performClick().assertIsSelected()
        compose.onNodeWithText("No item matches “cape” in Profile themes.").assertIsDisplayed()
        savePicture("nothing-found")
        compose.onNodeWithText("Show 1 match in all categories").performClick()
        compose.onNodeWithText("Star cape").assertIsDisplayed()

        compose.onNodeWithContentDescription("Clear search").performClick()
        compose.onNodeWithText("Ocean theme").assertIsDisplayed()
        compose.onNode(search).performTextInput("zebra")
        compose.onNodeWithText("No item matches “zebra”.").assertIsDisplayed()
        compose.activityRule.scenario.recreate()
        show()
        compose.onNodeWithText("zebra").assertIsDisplayed()
    }

    @Test
    fun anEmptyKidFilterSaysWhy() {
        rewards.value = listOf(FamilyReward("r2", "Trip to the park", 80, "Outing", "park", "", setOf("hero_1")))
        show()
        val otis = compose.onNode(hasText("Otis") and hasClickAction())
        otis.performClick().assertIsSelected().assertTouchHeightIsEqualTo(48.dp)
        compose.onNodeWithText("Nothing for Otis yet").assertIsDisplayed()
        compose.onNodeWithText("You have 1 reward, but it is not for Otis.").assertIsDisplayed()
        savePicture("empty-kid")
        compose.onNodeWithText("Show all kids’ rewards").performClick()
        compose.onNodeWithText("Trip to the park").assertIsDisplayed()
    }

    @Test
    fun aRewardCanBeGivenToOtherKids() {
        show()
        compose.onNodeWithText("Trip to the park").performClick()
        compose.onNodeWithText("Juniper").performScrollTo().assertIsSelected()
        compose.onNodeWithText("Otis").performScrollTo().performClick()
        compose.onNodeWithText("All kids").assertIsSelected()
        pressBack()
        assertEquals(listOf("setRewardHeroes r2 []"), services.calls)
    }

    @Test
    fun leavingTheTabSavesWhoARewardIsForAtOnce() {
        show()
        compose.onNodeWithText("Movie night").performClick()
        compose.onNodeWithText("Otis").performScrollTo().performClick()
        isOpen = false
        compose.waitForIdle()
        assertEquals(listOf("setRewardHeroes r1 [hero_2]"), services.calls)
    }

    @Test
    fun gearBonusesCanBeChanged() {
        show()
        compose.onNodeWithText("Digital shop").performClick()
        compose.onNodeWithText("Star cape").performClick()
        compose.onNodeWithText("Extra coin drops").performScrollTo().assertIsSelected()
        // Only what the website offers for a cape.
        compose.onNodeWithText("Happiness & joy").assertDoesNotExist()
        compose.onNodeWithText("Defense & armor").assertDoesNotExist()
        compose.onNodeWithText("AR toothbrush damage").performScrollTo().performClick().assertIsSelected()
        val percent = hasSetTextAction() and hasText("Bonus in percent")
        compose.onNode(percent).performScrollTo().performTextReplacement("201")
        compose.onNodeWithText("Done").performScrollTo().performClick()
        compose.onNodeWithText("Use a whole number from 0 to 200.").performScrollTo().assertIsDisplayed()
        savePicture("gear-wrong-bonus")
        compose.onNode(percent).performTextReplacement("40")
        compose.onNodeWithText("Done").performScrollTo().performClick()
        compose.onNodeWithText("Ocean theme").assertIsDisplayed().performClick()
        assertEquals("setGearBonus g1 Damage 40", services.calls.last())
        compose.onNodeWithText("Bonus in percent").assertDoesNotExist()
    }

    @Test
    fun aFailedAssignmentSaysWhyOnThePage() {
        services.failWith = Reason.Offline
        show()
        compose.onNodeWithText("Movie night").performClick()
        compose.onNodeWithText("Otis").performScrollTo().performClick()
        letPass(1_000)
        compose.onNodeWithText("Who it is for was not changed.", substring = true).performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("All kids").assertIsSelected()
        savePicture("kids-failed")
    }

    @Test
    fun emptyListsSayWhatToExpect() {
        rewards.value = emptyList()
        shopItems.value = emptyList()
        show()
        compose.onNodeWithText("No rewards yet").assertIsDisplayed()
        compose.onNodeWithText("Add a reward").assertIsDisplayed()
        savePicture("empty")
        compose.onNodeWithText("Digital shop").performClick()
        compose.onNodeWithText("The shop is empty").assertIsDisplayed()
    }

    @Test
    fun aSlowStartMentionsTheConnection() {
        show(SlowRewards().apply { rewardsFlow = emptyFlow() })
        compose.onNodeWithText("Loading rewards").assertIsDisplayed()
        compose.mainClock.advanceTimeBy(9_000)
        compose.onNodeWithText("This is taking a while.", substring = true).assertIsDisplayed()
    }

    @Test
    fun phone() = pictures("phone")

    @Test
    @Config(qualifiers = PHONE, fontScale = 1.5f)
    fun phoneWithLargeText() = pictures("phone-large-text")

    @Test
    @Config(qualifiers = TABLET)
    fun tablet() = pictures("tablet")

    @Test
    @Config(qualifiers = SMALL_LANDSCAPE, fontScale = 1.5f)
    fun smallWindow() = pictures("small-window")

    private fun pictures(name: String) {
        rewards.value = listOf(
            FamilyReward("a", "Pick the movie", 60, "Experience", "movie", "Popcorn too."),
            FamilyReward("b", "Trampoline park", 250, "Outing", "park", "An hour of jumping."),
            FamilyReward("c", "Ice cream trip", 120, "Treat", "icecream", "", setOf("hero_1")),
            FamilyReward("d", "Stay up 30 minutes", 80, "Privilege", "hotel", "", setOf("hero_2")),
            FamilyReward("e", LONG_NAME, 100_000, "Outing", "rocket", "Bring boots. ".repeat(10)),
        )
        shopItems.value = listOf(
            ShopItem("g1", ShopItemKind.Gear, "Dragon wings", 90, "Avatar Gear", GearBonus(GearBonusKind.Speed, 25)),
            ShopItem("g2", ShopItemKind.Gear, "Moon helmet", 45, "Accessories"),
            ShopItem("t1", ShopItemKind.Theme, "Ocean theme", 150),
            ShopItem("t2", ShopItemKind.Theme, "Forest theme", 150),
        )
        show()
        compose.onNodeWithContentDescription("Raise the price of Pick the movie, now 60 gold points")
            .assertExists().let { if (name != "small-window") it.assertHeightIsAtLeast(48.dp).assertWidthIsAtLeast(48.dp) }
        savePicture("list-$name")
        compose.onNodeWithText("Digital shop").performClick()
        savePicture("shop-$name")
        if (name != "small-window") {
            compose.onNodeWithText("Dragon wings").performClick()
            savePicture("gear-$name")
            pressBack()
        }
        compose.onNodeWithText("Real-life").performClick()
        if (name == "small-window") return

        compose.onAllNodes(hasScrollAction()).onFirst().performScrollToNode(hasText(LONG_NAME))
        compose.onNodeWithText(LONG_NAME).performClick()
        savePicture("item-$name")
        compose.onNodeWithText("Remove reward").performScrollTo().performClick()
        compose.onNodeWithText("Remove $LONG_NAME?").assertIsDisplayed()
        savePicture("remove-$name", compose.onNode(isDialog()))
        compose.onNodeWithText("Keep it").assertIsDisplayed().performClick()
        pressBack()

        compose.onNodeWithText("Add a reward").performClick()
        savePicture("add-$name")
        addButton().performScrollTo().assertIsDisplayed()
        savePicture("add-end-$name")
    }

    /** The page title says the same as the button. */
    private fun addButton() = compose.onNode(hasText("Add a reward") and hasClickAction())

    /** Pictures for people to look at, in feature/rewards/build/screenshots. They are not compared. */
    private fun savePicture(name: String, of: SemanticsNodeInteraction = compose.onRoot()) {
        compose.waitForIdle()
        val file = File("build/screenshots/rewards-$name.png").apply { parentFile?.mkdirs() }
        val bitmap = of.captureToImage().asAndroidBitmap()
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        compose.assertFits(name)
    }

    @Test
    @Config(qualifiers = PHONE, fontScale = 2f)
    fun phoneWithLargestText() = pictures("phone-largest-text")

    @Test
    @Config(qualifiers = WIDE_PHONE)
    fun widerPhone() = pictures("phone-wide")
}

private const val LONG_NAME = "A whole weekend at the big adventure park with cousins"
private const val PHONE = "w360dp-h792dp-port-xhdpi"
private const val TABLET = "w1280dp-h800dp-land-xhdpi"
private const val SMALL_LANDSCAPE = "w568dp-h320dp-land-xhdpi"

private const val WIDE_PHONE = "w411dp-h914dp-xhdpi"
