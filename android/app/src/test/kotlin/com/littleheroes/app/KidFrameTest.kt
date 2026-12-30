package com.littleheroes.app

import androidx.activity.ComponentActivity
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import com.littleheroes.core.data.Switches
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.ReadAloud
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidEntry
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.core.push.PushDestination
import com.littleheroes.core.testing.assertReachable
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val PHONE_SIZE = "w360dp-h792dp-port-xhdpi"

private val words = listOf("Quests", "Map", "Pets", "Shop", "Arcade")

/** The frame around stand-in areas: each says where it is, and Learning opens a full-screen battle. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36, 37], qualifiers = TABLET, application = TestHeroApplication::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class KidFrameTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private var otisPlays by mutableStateOf(false)
    private var alert by mutableStateOf<PushDestination?>(null)
    private val voice = object : ReadAloud {
        var stops = 0
        override val speaking: String? = null
        override fun speak(text: String) = Unit
        override fun stop() {
            stops++
        }
    }

    private val standIn = KidEntry(ready = true, fullScreen = { it == "battle" }) { scope, detail ->
        var taps by rememberSaveable { mutableIntStateOf(0) }
        val here = "${scope.kid.name} at ${detail ?: "start"}, $taps taps"
        MainButton(here, {
            taps++
            scope.nav.open(KidPlace(KidArea.Learning, if (detail == null) "quiz" else "battle"))
        })
    }

    @Before
    fun show() = compose.setContent {
        val kid = compose.activity.family.kid
        LittleHeroesTheme {
            CompositionLocalProvider(LocalReadAloud provides voice) {
                val now = if (otisPlays) kid.otis else kid.juniper
                key(now.id) {
                    KidFrame(compose.activity.family, now, {}, { if (it == KidArea.Pets) KidEntry(false) { _, _ -> Text("unfinished") } else standIn }, alert, { alert = null })
                }
            }
        }
    }

    @Test
    fun areasOpenOnTopOfEachOtherAndKeepTheirPlace() {
        compose.onNodeWithText("Juniper at start, 0 taps").performClick()
        // Learning belongs to the map.
        tab("Map").assertIsSelected()
        compose.onNodeWithText("Juniper at quiz, 0 taps").performClick()
        compose.onNodeWithText("Juniper at battle, 0 taps").assertIsDisplayed()
        compose.onAllNodesWithText("Quests").assertCountEquals(0)
        back()
        compose.onNodeWithText("Juniper at quiz, 1 taps").assertIsDisplayed()
        back()
        compose.onNodeWithText("Juniper at start, 1 taps").assertIsDisplayed()
        assertTrue(voice.stops >= 4)
    }

    @Test
    fun anotherKidStartsFresh() {
        compose.onNodeWithText("Juniper at start, 0 taps").performClick()
        compose.runOnUiThread { otisPlays = true }
        compose.onNodeWithText("Otis at start, 0 taps").assertIsDisplayed()
    }

    @Test
    fun aTappedAlertWaitsForItsOwnKid() {
        compose.runOnUiThread { alert = PushDestination.KidShop(compose.activity.family.kid.otis.id) }
        tab("Quests").assertIsSelected()
        compose.runOnUiThread { otisPlays = true }
        tab("Shop").assertIsSelected()
        compose.runOnIdle { assertNull(alert) }
    }

    @Test
    fun theWidgetsBrushButtonOpensTheBattle() {
        compose.runOnUiThread { alert = PushDestination.KidBrushing(compose.activity.family.kid.juniper.id) }
        // It opens on top of the quests, and belongs to no tab.
        tab("Quests").assertIsNotSelected()
        compose.runOnIdle { assertNull(alert) }
    }

    @Test
    fun anUnfinishedAreaIsNeverShown() {
        tab("Pets").performClick()
        compose.onNodeWithText("Not here yet").assertIsDisplayed()
        compose.onAllNodesWithText("unfinished").assertCountEquals(0)
    }

    @Test
    fun aRestingAreaClosesOnceItsBattleEnded() {
        compose.onNodeWithText("Juniper at start, 0 taps").performClick()
        compose.onNodeWithText("Juniper at quiz, 0 taps").performClick()
        rest("learning", "quests")
        compose.onNodeWithText("Juniper at battle, 0 taps").assertIsDisplayed()
        back()
        compose.onNodeWithText("Taking a little rest").assertIsDisplayed()
        // The daily screen never rests.
        back()
        back()
        compose.onNodeWithText("Juniper at start, 1 taps").assertIsDisplayed()

        tab("Map").performClick()
        compose.onNodeWithText("Juniper at start, 0 taps").assertIsDisplayed()
        rest("map")
        compose.onNodeWithText("Taking a little rest").assertIsDisplayed()
        rest()
        compose.onNodeWithText("Juniper at start, 0 taps").assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = PHONE_SIZE)
    fun thePhonesMenuIsSlim() {
        for (word in words) tab(word).assertIsDisplayed().assertHeightIsAtLeast(48.dp).assertWidthIsAtLeast(72.dp)
        val height = tab("Shop").getBoundsInRoot().height
        assertTrue("$height", height <= 66.dp)
        tab("Shop").performClick().assertIsSelected()
        compose.onRoot().savePicture("kid-menu-phone")
        compose.assertReachable("kid-menu-phone")
    }

    @Test
    @Config(qualifiers = PHONE_SIZE, fontScale = 2f)
    fun thePhonesMenuKeepsItsWordsWholeWithLargeText() = wordsAreWhole()

    @Test
    @Config(qualifiers = "w792dp-h360dp-land-xhdpi")
    fun allFiveFitAPhoneOnItsSide() {
        wordsAreWhole()
        // Room for the status bar and the gesture line stays free.
        val height = tab("Arcade").getBoundsInRoot().bottom - tab("Quests").getBoundsInRoot().top
        assertTrue("$height", height <= 312.dp)
        compose.onRoot().savePicture("kid-menu-phone-side")
        compose.assertReachable("kid-menu-phone-side")
    }

    private fun wordsAreWhole() {
        for (word in words) {
            tab(word).assertIsDisplayed()
            val laidOut = mutableListOf<TextLayoutResult>()
            compose.onNodeWithText(word, useUnmergedTree = true).performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(laidOut) }
            assertFalse(word, laidOut.single().hasVisualOverflow)
        }
    }

    private fun rest(vararg areas: String) = compose.runOnUiThread {
        compose.activity.family.switchesAre(Switches(restingAreas = areas.toSet()))
    }

    private fun tab(label: String) = compose.onNode(hasText(label) and isSelectable())

    private fun back() {
        compose.waitForIdle()
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
    }
}
