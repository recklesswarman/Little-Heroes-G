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
    fun aKidDeviceSaysItIsNotReadyAndCanBeUndone() {
        compose.onNodeWithText("A kid").assertHeightIsAtLeast(48.dp).performClick()
        compose.onNodeWithText("Kids' screens aren't in this app yet").assertIsDisplayed()
        compose.onRoot().savePicture("kid-not-ready")
        compose.onNodeWithText("Go back").assertHeightIsAtLeast(48.dp).performClick()
        compose.onNodeWithText("Who uses this device?").assertIsDisplayed()
        assertNull(DeviceRoleStore(compose.activity).role)
    }

    @Test
    fun theSystemBackButtonReturnsToTheQuestion() {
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
    @Config(application = NotConnectedApplication::class)
    fun withoutRealServicesAParentIsToldAndNoFamilyShows() {
        compose.onNodeWithText("A parent").performClick()
        compose.onNodeWithText("Signing in isn't ready yet").assertIsDisplayed()
        compose.onNodeWithText("Go back").performClick()
        compose.onNodeWithText("Who uses this device?").assertIsDisplayed()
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
        compose.onNodeWithText("A kid").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("A parent").performScrollTo().assertIsDisplayed()
    }
}
