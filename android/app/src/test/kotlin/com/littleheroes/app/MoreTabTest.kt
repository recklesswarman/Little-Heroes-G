package com.littleheroes.app

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.littleheroes.core.data.AppRelease
import com.littleheroes.core.data.AppUpdate
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.testing.assertReachable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = PHONE)
class MoreTabTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val services = FakeHeroServices()

    private fun show() = compose.setContent {
        LittleHeroesTheme {
            Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                MoreTab(services, "parent@example.com", onOpenKids = {})
            }
        }
    }

    private val onWeb = SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "Opens on the web")

    @Test
    fun pagesOpenInTheAppAndBackReturnsToTheList() {
        show()
        compose.onRoot().savePicture("more-with-pages")
        compose.assertReachable("more-with-pages")
        for ((row, words) in mapOf("Kids and household" to "Your family", "Tasks and routines" to "At a set time", "Learning level" to "Every level can win the battle", "Spelling words" to "This week", "Brushing songs" to "Your list", "Reward studio" to "What do you want to make", "Weekly new items" to "New items every week", "Story controls" to "Whole family", "Rex companion" to "How Rex talks", "App updates" to "On this phone")) {
            compose.onNodeWithText(row).assert(!onWeb).performScrollTo().performClick()
            compose.onNodeWithText(words, substring = true).assertExists()
            compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
            // The list stays where it was, so after the last rows its top is out of view.
            compose.onNodeWithText("Family and habits").assertExists()
        }
        assertNull(shadowOf(compose.activity).nextStartedActivity)
    }

    @Test
    fun aNewVersionHasACardAtTheTopOnlyWhenThereIsOne() {
        show()
        compose.onNodeWithText("Version 2, up to date").assertExists()
        compose.onNodeWithText("See what’s new and update").assertDoesNotExist()
        services.appUpdate.value = AppUpdate(2, AppRelease(3, 45_000_000, "a", services.now), services.now)
        compose.onNodeWithText("See what’s new and update").assertIsDisplayed()
        compose.onRoot().savePicture("more-with-new-version")
        compose.assertReachable("more-with-new-version")
        compose.onNodeWithText("See what’s new and update").performClick()
        compose.onNodeWithText("On this phone").assertExists()
    }

    @Test
    fun pagesOpenFromScreenTimeAndBackReturnsThere() {
        show()
        fun back() = compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.onNodeWithText("Screen time and bedtime").assert(!onWeb).performScrollTo().performClick()
        for (link in listOf("Bedtime", "Tablet internet", "Rex's bedtime")) {
            compose.onNodeWithText(link).performScrollTo().performClick()
            compose.onNodeWithText("Screen time").assertDoesNotExist()
            back()
            compose.onNodeWithText("Screen time").assertExists()
        }
        back()
        compose.onNodeWithText("Family and habits").assertExists()
    }

    @Test
    fun theInsightPagesOpenAndBackGoesWhereTheParentCameFrom() {
        show()
        fun back() = compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        for ((row, title) in mapOf(
            "Progress overview" to "Progress", "Learning standards" to "Learning skills", "Activity and ledger" to "Activity",
            "AI coaching and reports" to "Coaching", "Sunday report" to "Sunday report",
        )) {
            compose.onNodeWithText(row).assert(!onWeb).performScrollTo().performClick()
            compose.onNodeWithText(title).assertExists()
            back()
            compose.onNodeWithText("Family and habits").assertExists()
        }
        compose.onNodeWithText("Progress overview").performScrollTo().performClick()
        compose.onNodeWithText("Coaching").performScrollTo().performClick()
        compose.onNodeWithText("Ask a question").performScrollTo().performClick()
        back()
        compose.onNodeWithText("Write it").assertExists()
        back()
        compose.onNodeWithText("Tasks and habits done").assertExists()
    }

    @Test
    fun aTappedReminderOpensTheSpellingWordsEachTime() {
        var tapped by mutableStateOf(false)
        compose.setContent {
            LittleHeroesTheme {
                MoreTab(services, "parent@example.com", onOpenKids = {}, toSpelling = tapped, onAlertShown = { tapped = false })
            }
        }
        compose.onNodeWithText("Screen time and bedtime").performScrollTo().performClick()
        repeat(2) {
            compose.runOnUiThread { tapped = true }
            compose.onNodeWithText("This week").assertExists()
            compose.runOnIdle { assertFalse(tapped) }
            compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
            compose.onNodeWithText("Family and habits").assertExists()
        }
    }

    @Test
    fun aTappedAlertOpensTheNewVersion() {
        var tapped by mutableStateOf(true)
        compose.setContent {
            LittleHeroesTheme {
                MoreTab(services, "parent@example.com", onOpenKids = {}, toUpdates = tapped, onAlertShown = { tapped = false })
            }
        }
        compose.onNodeWithText("Family and habits").assertDoesNotExist()
        compose.onNodeWithText("On this phone").assertExists()
        compose.runOnIdle { assertFalse(tapped) }
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.onNodeWithText("Family and habits").assertExists()
    }

    @Test
    fun theFridgeDisplayOpensOnTheWebsite() {
        show()
        compose.onNodeWithText("Sunday report").performScrollTo().performClick()
        compose.onNodeWithText("Fridge display").assert(onWeb).performScrollTo().performClick()
        assertEquals(
            "https://littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app/fridge",
            shadowOf(compose.activity).nextStartedActivity.dataString,
        )
    }

    @Test
    fun theWayBackIsKept() {
        val restoring = StateRestorationTester(compose)
        restoring.setContent { LittleHeroesTheme { MoreTab(services, "parent@example.com", onOpenKids = {}) } }
        for (link in listOf("Screen time and bedtime", "Rex's bedtime", "Blocked topics")) compose.onNodeWithText(link).performScrollTo().performClick()
        compose.onNodeWithText("Story controls").assertExists()
        restoring.emulateSavedInstanceStateRestore()
        for (page in listOf("Story controls", "How Rex talks", "Rex's bedtime", "Family and habits")) {
            compose.onNodeWithText(page).assertExists()
            compose.onNodeWithText("Back").takeIf { page != "Family and habits" }?.performScrollTo()?.performClick()
        }
    }
}
