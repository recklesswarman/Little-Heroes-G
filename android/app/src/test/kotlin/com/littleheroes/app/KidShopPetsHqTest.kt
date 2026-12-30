package com.littleheroes.app

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.littleheroes.core.testing.assertReachable
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The shop, the pets and Hero HQ inside the kids' frame. Their own modules test what they do. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = TABLET, application = KidDeviceApplication::class)
class KidShopPetsHqTest {
    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    @Test
    fun wideTabletOpensAllThree() = openAll("wide")

    @Test
    @Config(qualifiers = TABLET_UPRIGHT)
    fun tallTabletOpensAllThree() = openAll("tall")

    private fun openAll(shape: String) {
        tab("Shop").performClick()
        tab("Family treats").assertIsSelected()
        compose.onRoot().savePicture("kid-shop-$shape")
        compose.assertReachable("kid-shop-$shape")
        tab("Pets").performClick()
        tab("Care").assertIsSelected()
        compose.onRoot().savePicture("kid-pets-$shape")
        compose.assertReachable("kid-pets-$shape")
        tab("Quests").performClick()
        compose.onNodeWithContentDescription("Hero HQ").performClick()
        compose.onNodeWithText("Trophy room").assertIsDisplayed()
        compose.onRoot().savePicture("kid-hq-$shape")
        compose.assertReachable("kid-hq-$shape")
    }

    @Test
    fun heroHqLeadsToPetTripsAndDressUp() {
        compose.onNodeWithContentDescription("Hero HQ").performClick()
        compose.onNodeWithText("Trophy room").performClick()
        tab("Treasures").performClick()
        compose.onAllNodesWithText("Pet trips").onFirst().performScrollTo().performClick()
        tab("Pets").assertIsSelected()
        tab("Trips").assertIsSelected()

        tab("Quests").performClick()
        compose.onNodeWithContentDescription("Hero HQ").performClick()
        compose.onNodeWithContentDescription("Boots", substring = true).performClick()
        tab("Dress up").assertIsSelected()
    }

    @Test
    fun aMoveStartsRightAwayAndEndsAtTheMoves() {
        tab("Pets").performClick()
        tab("Moves").performClick()
        compose.onNodeWithText("Start").performClick()
        compose.onNodeWithText("Dino Workout").assertIsDisplayed()
        compose.onAllNodesWithText("Quests").assertCountEquals(0)
        compose.onRoot().savePicture("kid-moves-started")
        compose.assertReachable("kid-moves-started")
        compose.waitForIdle()
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        tab("Moves").assertIsSelected()
    }

    @Test
    fun aVillainOpensTheBrushingBattle() {
        compose.onNodeWithContentDescription("Hero HQ").performClick()
        compose.onNodeWithText("Trophy room").performClick()
        tab("Villains").performClick()
        compose.onAllNodesWithText("Battle").onFirst().performClick()
        compose.onNodeWithText("Brush together").assertExists()
    }

    private fun tab(label: String) = compose.onNode(hasText(label) and isSelectable())
}
