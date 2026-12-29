package com.littleheroes.feature.screentime

import com.littleheroes.core.testing.assertFits
import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.littleheroes.core.data.InternetAnswer
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

private const val PHONE = "w360dp-h792dp-port-xhdpi"

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = PHONE)
class TabletInternetPageTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val family = FakeHeroServices()

    private fun show() = compose.setContent {
        LittleHeroesTheme {
            Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) { TabletInternetPage(family, {}) }
        }
    }

    private fun picture(name: String) {
        compose.waitForIdle()
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
        compose.assertFits(name)
    }

    @Test
    fun aTabletIsTurnedOffAndPutBackOnSchedule() {
        show()
        compose.onNodeWithText("Juniper's tablet").assertIsDisplayed()
        picture("internet")
        compose.onNodeWithContentDescription("Turn off now: Juniper's tablet").performClick()
        compose.onNodeWithContentDescription("Turn on now: Juniper's tablet").assertIsDisplayed()
        compose.onNodeWithContentDescription("Back to schedule: Otis's tablet").performScrollTo().performClick()
        assertEquals(listOf("look true", "Off juniper-1", "Auto otis-1"), family.calls)
    }

    @Test
    fun removingATabletIsAskedFirst() {
        show()
        compose.onNodeWithContentDescription("Remove: Otis's tablet").performScrollTo().performClick()
        compose.onNodeWithText("Remove Otis's tablet?").assertIsDisplayed()
        compose.onNodeWithText("Keep").performClick()
        compose.onNodeWithText("Remove all tablets from the filter").performScrollTo()
        picture("internet-settings")
        compose.onNodeWithText("Tell me when it goes on or off").assertIsOff()
        assertEquals(listOf("look true"), family.calls)
        compose.onNodeWithContentDescription("Remove: Otis's tablet").performScrollTo().performClick()
        compose.onNode(hasText("Remove") and hasAnyAncestor(isDialog())).performClick()
        compose.onNodeWithText("Otis's tablet").assertDoesNotExist()
    }

    @Test
    fun aTabletIsAddedForAKid() {
        show()
        compose.onNodeWithText("Add a tablet").performScrollTo().performClick()
        compose.onNodeWithText("Add tablet").assertIsNotEnabled()
        compose.onNodeWithText("Unknown device").performScrollTo().performClick()
        picture("internet-add")
        compose.onNodeWithText("Add tablet").performClick()
        compose.onNodeWithText("For every tablet").performScrollTo().assertIsDisplayed()
        assertTrue(family.calls.last(), "Juniper's tablet/hero_1/AA:BB:CC:00:00:03/21:00-07:00" in family.calls.last())
    }

    @Test
    fun aPiThatDoesNotAnswerIsSaidPlainly() {
        family.internetAnswer = InternetAnswer.NoAnswer
        show()
        compose.onNodeWithText("Your family Pi didn't answer, so nothing here can be seen or changed right now.").assertIsDisplayed()
        compose.onNodeWithText("Juniper's tablet").assertDoesNotExist()
        picture("internet-no-pi")
    }

    @Test
    fun aPiThatGoesAwayKeepsTheListAndSaysNothingChanged() {
        show()
        family.internetAnswer = InternetAnswer.NoAnswer
        compose.onNodeWithContentDescription("Turn off now: Juniper's tablet").performClick()
        compose.onNodeWithText("Your family Pi didn't answer, so nothing changed.").assertIsDisplayed()
        compose.onNodeWithContentDescription("Turn off now: Juniper's tablet").assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = PHONE, fontScale = 2f)
    fun largestText() = aTabletIsAddedForAKid()
}
