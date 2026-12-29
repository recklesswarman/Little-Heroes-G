package com.littleheroes.widget.window

import android.content.Context
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import com.littleheroes.core.data.Reason
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.widget.WidgetNews
import com.littleheroes.widget.WidgetStore
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w360dp-h792dp-port-xhdpi")
class WindowsTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val fake = FakeHeroServices()
    private val store = WidgetStore(RuntimeEnvironment.getApplication().getSharedPreferences("windows", Context.MODE_PRIVATE))
    private val closed = mutableListOf<String>()

    @Before
    fun parentsPhone() = store.change { WidgetNews(family = "f", isParentDevice = true) }

    private fun show(ask: WidgetAsk) {
        val model = AnswerModel(fake, store, ask) { }
        compose.setContent { LittleHeroesTheme { AnswerWindow(model, { closed += "closed" }, { closed += "app" }, { closed += it }, fake.now) } }
        compose.waitForIdle()
    }

    @Test
    fun approvingNamesEverythingAndTakesThePin() {
        show(WidgetAsk.Approve("req_2"))
        compose.onNodeWithText("Approve this?").assertIsDisplayed()
        compose.onNodeWithText("Make the bed").assertIsDisplayed()
        compose.onNodeWithText("Otis, 3 min ago").assertIsDisplayed()
        compose.onNodeWithText("Otis gets 10 gold points.").assertIsDisplayed()
        compose.onNodeWithText("Approve").assertIsNotEnabled()
        "1234".forEach { compose.onNodeWithText(it.toString()).performScrollTo().performClick() }
        compose.onNodeWithContentDescription("4 digits entered").assertExists()
        compose.onNodeWithText("Approve").assertIsEnabled().performClick()
        compose.waitForIdle()
        assertEquals(listOf("Approved"), closed)
    }

    @Test
    fun rejectingHasNoKeypad() {
        show(WidgetAsk.Reject("req_3"))
        compose.onNodeWithText("Reject this?").assertIsDisplayed()
        compose.onNodeWithText("Otis keeps the 50 gold points.").assertIsDisplayed()
        compose.onAllNodesWithText("1").fetchSemanticsNodes().let { assertEquals(0, it.size) }
        compose.onNodeWithText("Close").performClick()
        assertEquals(listOf("closed"), closed)
        assertEquals(emptyList<String>(), fake.calls)
    }

    @Test
    fun withoutInternetItSaysThatNothingChanged() {
        fake.homeScreen.online.value = false
        show(WidgetAsk.Approve("req_1"))
        compose.onNodeWithText("No connection").assertIsDisplayed()
        compose.onNodeWithText("Nothing was changed. Your PIN is checked online. Connect to the internet, then try again.").assertIsDisplayed()
        compose.onNodeWithText("Try again").performClick()
        compose.onNodeWithText("Approve this?").assertIsDisplayed()
    }

    @Test
    fun aMessageIsWrittenAndSent() {
        fake.unlock.unlockedUntil.now = fake.now.plusSeconds(600)
        val model = MessageModel(fake, store)
        compose.setContent { LittleHeroesTheme { MessageWindow(model, { }, { }, { closed += it }) } }
        compose.onNodeWithText("Send to all kids").assertIsNotEnabled()
        compose.onNodeWithText("Otis").performClick()
        compose.onNodeWithContentDescription("Your message").performTextInput("Shoes on")
        fake.failWith = Reason.Offline
        compose.onNodeWithText("Send to Otis").performClick()
        compose.onNodeWithText("No connection. Check your internet, then try again.").assertExists()
        fake.failWith = null
        compose.onNodeWithText("Time to brush").performScrollTo().performClick()
        compose.onNodeWithText("Send to Otis").performClick()
        compose.waitForIdle()
        assertEquals(listOf("Sent to Otis"), closed)
        assertEquals("sendMessage hero_2 Time to brush", fake.calls.last())
    }

    @Test
    fun aKidIsPicked() {
        val model = KidPickModel(fake, store, 7)
        compose.setContent { LittleHeroesTheme { KidPickWindow(model, { }, { }, { closed += "picked" }) } }
        compose.onNodeWithText("Whose widget is this?").assertIsDisplayed()
        compose.onNodeWithText("Juniper").performClick()
        compose.waitForIdle()
        assertEquals(mapOf(7 to "hero_1"), store.news.value.chosen)
        assertEquals(listOf("picked"), closed)
    }
}
