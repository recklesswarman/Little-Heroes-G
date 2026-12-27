package com.littleheroes.app

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The More tab once every page in it can save. [ParentAppTest] shows it as it is now. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = PHONE)
class MoreTabTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun show() = compose.setContent {
        LittleHeroesTheme {
            Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                MorePages(FakeHeroServices(), "parent@example.com", notReady = emptySet())
            }
        }
    }

    private val onWeb = SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "Opens on the web")

    @Test
    fun pagesOpenInTheAppAndBackReturnsToTheList() {
        show()
        compose.onRoot().savePicture("more-with-pages")
        for ((row, words) in mapOf("Learning level" to "Every level can win the battle", "Brushing songs" to "Your list", "Story controls" to "Whole family")) {
            compose.onNodeWithText(row).assert(!onWeb).performScrollTo().performClick()
            compose.onNodeWithText(words, substring = true).assertExists()
            compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
            compose.onNodeWithText("Family and habits").assertIsDisplayed()
        }
        assertNull(shadowOf(compose.activity).nextStartedActivity)
    }

    @Test
    fun rowsOnTheWebSaySo() {
        show()
        compose.onNodeWithText("Meal planner").assert(onWeb)
    }
}
