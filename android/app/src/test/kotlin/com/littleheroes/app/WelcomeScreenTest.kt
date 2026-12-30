package com.littleheroes.app

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.Account
import com.littleheroes.core.data.Switches
import com.littleheroes.core.testing.assertReachable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Runs the real app start on Android 16 and 17, the versions the family uses. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = PHONE, application = TestHeroApplication::class)
class WelcomeScreenTest {
    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    @Test
    fun aNewKidDeviceAsksForTheHouseholdAndCanBeUndone() {
        compose.activity.family.accountIs(Account.SignedOut)
        compose.onNodeWithText("A kid").assertHeightIsAtLeast(48.dp).performClick()
        compose.onNodeWithText("Join your family").assertIsDisplayed()
        compose.onRoot().savePicture("kid-join")
        compose.assertReachable("kid-join")
        compose.onNodeWithText("Back").assertHeightIsAtLeast(48.dp).performClick()
        compose.onNodeWithText("Who uses this device?").assertIsDisplayed()
        assertNull(DeviceRoleStore(compose.activity).role)
    }

    @Test
    fun theSystemBackButtonReturnsToTheQuestion() {
        compose.activity.family.accountIs(Account.SignedOut)
        compose.onNodeWithText("A kid").performClick()
        compose.waitForIdle()
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.onNodeWithText("Who uses this device?").assertIsDisplayed()
    }

    @Test
    fun theAnswerIsRemembered() {
        compose.onNodeWithText("A parent").performClick()
        compose.waitForIdle()
        assertEquals(DeviceRole.Parent, DeviceRoleStore(compose.activity).role)
        compose.activityRule.scenario.recreate()
        compose.onAllNodesWithText("Who uses this device?").assertCountEquals(0)
    }

    @Test
    fun aTooOldAppOnlyAsksForAnUpdate() {
        val family = compose.activity.family
        compose.runOnUiThread { family.switchesAre(Switches(oldestVersion = 1_000_000)) }
        compose.onNodeWithText("Little Heroes needs an update").assertIsDisplayed()
        compose.onAllNodesWithText("A kid").assertCountEquals(0)
        compose.onRoot().savePicture("too-old")
        compose.assertReachable("too-old")
        compose.onNodeWithText("Check again").performClick()
        compose.waitForIdle()
        assertEquals(1, family.calls.count { it == "refreshSwitches" })
        compose.onNodeWithText("Grown-ups: update now").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("App updates").assertIsDisplayed()
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
        compose.onNodeWithText("Little Heroes needs an update").assertIsDisplayed()
        compose.runOnUiThread { family.switchesAre(Switches()) }
        compose.onNodeWithText("A kid").assertIsDisplayed()
    }

    @Test
    fun phoneShowsBothChoices() = assertBothChoicesFit("phone")

    @Test
    @Config(qualifiers = TABLET)
    fun tabletShowsBothChoices() = assertBothChoicesFit("tablet")

    @Test
    @Config(qualifiers = SMALL_PHONE, fontScale = 1.5f)
    fun largeTextShowsBothChoices() = assertBothChoicesFit("small-phone-large-text")

    private fun assertBothChoicesFit(name: String) {
        compose.onRoot().savePicture("welcome-$name")
        compose.assertReachable("welcome-$name")
        compose.onNodeWithText("A kid").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("A parent").performScrollTo().assertIsDisplayed()
    }
}
