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
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import com.littleheroes.core.data.Reason
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
import org.junit.Assert.assertFalse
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
class ThingsPageTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val family = FakeHeroServices()

    private fun open() {
        compose.setContent { LittleHeroesTheme { Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) { ThingsPage(family, {}) } } }
        compose.waitForIdle()
    }

    private fun shown(text: String) = compose.onNodeWithText(text).assertIsDisplayed()
    /** In large text the list is longer than the phone. */
    private fun scrolledTo(text: String) {
        compose.onAllNodes(hasScrollAction()).onFirst().performScrollToNode(hasText(text))
        shown(text)
    }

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

    private fun saysHowKidsGetThem(shape: String) {
        open()
        scrolledTo("Pet gear, a gift for all kids")
        scrolledTo("Villain, pays 65 coins")
        scrolledTo("Furniture, 200 coins in the shop for Juniper")
        scrolledTo("Pet snack, for a habit, for Otis")
        savePicture("things-$shape")
    }

    @Test
    fun saysHowKidsGetThemOnAPhone() = saysHowKidsGetThem("phone")

    @Test
    @Config(qualifiers = "w1280dp-h800dp-land-mdpi")
    fun saysHowKidsGetThemOnATablet() = saysHowKidsGetThem("tablet")

    @Test
    fun showsOneShelf() {
        open()
        press("HQ")
        shown("Cozy Starlight Bed")
        gone("Cyber Visor")
        press("Quests")
        shown("Plaque Sugar King")
        gone("Cozy Starlight Bed")
    }

    @Test
    fun asksBeforeItTakesSomethingBack() {
        open()
        tap("Take back Cyber Visor")
        press("Keep it")
        assertFalse("takeBack t1" in family.calls)
        family.failWith = Reason.Cancelled
        tap("Take back Cyber Visor")
        press("Take back")
        shown("Nothing changed, because your PIN wasn't entered.")
        shown("Cyber Visor")
        family.failWith = null
        tap("Take back Cyber Visor")
        press("Take back")
        shown("Cyber Visor is taken back.")
        gone("Cyber Visor")
        assertTrue("takeBack t1" in family.calls)
    }

    @Test
    fun saysWhenThereIsNothing() {
        family.studio.things.value = emptyList()
        open()
        shown("Nothing here yet")
    }

    private fun givesAgain(shape: String) {
        open()
        gone("Give again")
        family.studio.notReceived.value = mapOf("t1" to listOf("hero_2"))
        compose.waitForIdle()
        shown("Not received: Otis")
        savePicture("things-again-$shape")
        family.failWith = Reason.Offline
        tap("Give again: Cyber Visor, to Otis")
        shown("Couldn't reach the server. Check your connection and try again.")
        shown("Not received: Otis")
        family.failWith = null
        tap("Give again: Cyber Visor, to Otis")
        shown("A wrapped gift waits: Cyber Visor.")
        gone("Not received: Otis")
        assertTrue("giveAgain t1" in family.calls)
    }

    @Test
    fun givesAGiftAgainOnAPhone() = givesAgain("phone")

    @Test
    @Config(qualifiers = "w1280dp-h800dp-land-mdpi")
    fun givesAGiftAgainOnATablet() = givesAgain("tablet")

    @Test
    @Config(qualifiers = PHONE, fontScale = 2f)
    fun saysHowKidsGetThemWithLargestText() = saysHowKidsGetThem("phone-largest-text")

    @Test
    @Config(qualifiers = PHONE, fontScale = 2f)
    fun givesAGiftAgainWithLargestText() = givesAgain("phone-largest-text")
}
