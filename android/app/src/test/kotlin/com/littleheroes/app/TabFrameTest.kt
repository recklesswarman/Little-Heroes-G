package com.littleheroes.app

import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.design.LittleHeroesTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Tabs with a stand-in page each: a counter of opened pages that Back closes one by one. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36, 37], qualifiers = PHONE, application = TestHeroApplication::class)
class TabFrameTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private var visit by mutableIntStateOf(0)
    private var alertTapped by mutableStateOf<ParentTab?>(null)

    class Memory : ViewModel() {
        var opened = 0
    }

    @Before
    fun show() = compose.setContent {
        LittleHeroesTheme {
            TabFrame(owner = "uid", securityVisit = visit, toTab = alertTapped, onTabShown = { alertTapped = null }) { tab ->
                var pages by rememberSaveable { mutableIntStateOf(0) }
                val memory = viewModel { Memory() }
                BackHandler(enabled = pages > 0) { pages-- }
                // Pages with text fields add imePadding of their own.
                Column(Modifier.fillMaxSize().testTag("page").imePadding(), Arrangement.SpaceBetween) {
                    Button({ pages++; memory.opened++ }) { Text("$tab page $pages, opened ${memory.opened}") }
                    Box(Modifier.fillMaxWidth().height(1.dp).testTag("page end"))
                }
            }
        }
    }

    @Test
    fun eachTabKeepsItsPlace() {
        open("Inbox page 0, opened 0")
        open("Inbox page 1, opened 1")
        tab("Security").performClick()
        open("Security page 0, opened 0")
        tab("Rewards").performClick()
        tab("Inbox").performClick()
        compose.onNodeWithText("Inbox page 2, opened 2").assertIsDisplayed()
        tab("Security").performClick()
        compose.onNodeWithText("Security page 1, opened 1").assertIsDisplayed()
    }

    @Test
    fun backClosesATabsOwnPagesBeforeGoingToInbox() {
        tab("Rewards").performClick()
        open("Rewards page 0, opened 0")
        back()
        tab("Rewards").assertIsSelected()
        compose.onNodeWithText("Rewards page 0, opened 1").assertIsDisplayed()
        back()
        tab("Inbox").assertIsSelected()
    }

    @Test
    fun aTappedAlertOpensItsTabEachTime() {
        repeat(2) {
            tab("Rewards").performClick()
            compose.runOnUiThread { alertTapped = ParentTab.Inbox }
            tab("Inbox").assertIsSelected()
            compose.runOnUiThread { alertTapped = ParentTab.More }
            tab("More").assertIsSelected()
        }
        assertNull(alertTapped)
    }

    @Test
    fun securityStartsOverAfterLocking() {
        tab("Rewards").performClick()
        open("Rewards page 0, opened 0")
        tab("Security").performClick()
        open("Security page 0, opened 0")
        compose.runOnUiThread { visit++ }
        compose.onNodeWithText("Security page 0, opened 0").assertIsDisplayed()
        tab("Rewards").performClick()
        compose.onNodeWithText("Rewards page 1, opened 1").assertIsDisplayed()
    }

    @Test
    fun aPageStaysClearOfTheBarsAndSitsRightAboveTheKeyboard() {
        val screen = compose.onRoot().getUnclippedBoundsInRoot()
        insets(status = 24, navigation = 48, keyboard = 0)
        assertEquals(24f, compose.onNodeWithTag("page").getUnclippedBoundsInRoot().top.value, 1f)
        val barTop = tab("Inbox").assertIsDisplayed().getUnclippedBoundsInRoot().top
        assertEquals(barTop.value, compose.onNodeWithTag("page end").getUnclippedBoundsInRoot().bottom.value, 1f)

        // Also halfway through the keyboard's opening or closing.
        listOf(300, 100).forEach { keyboard ->
            insets(status = 24, navigation = 48, keyboard = keyboard)
            val end = compose.onNodeWithTag("page end").getUnclippedBoundsInRoot().bottom
            assertEquals(screen.bottom.value - keyboard, end.value, 1f)
        }
    }

    /** What Android tells the app about the bars and the keyboard, in dp. */
    private fun insets(status: Int, navigation: Int, keyboard: Int) {
        fun px(dp: Int) = (dp * compose.density.density).toInt()
        compose.runOnUiThread {
            val content = compose.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0)
            ViewCompat.dispatchApplyWindowInsets(
                content,
                WindowInsetsCompat.Builder()
                    .setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, px(status), 0, 0))
                    .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, px(navigation)))
                    .setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, px(keyboard)))
                    .build(),
            )
        }
        compose.waitForIdle()
    }

    private fun open(button: String) {
        compose.onNodeWithText(button).performClick()
    }

    private fun tab(label: String) = compose.onNode(hasText(label) and isSelectable())

    private fun back() {
        compose.waitForIdle()
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
    }
}
