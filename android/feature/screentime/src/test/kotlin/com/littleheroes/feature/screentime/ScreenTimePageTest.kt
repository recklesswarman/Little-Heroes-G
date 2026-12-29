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
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import com.littleheroes.core.data.Reason
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

private const val PHONE = "w360dp-h792dp-port-xhdpi"

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = PHONE)
class ScreenTimePageTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val family = FakeHeroServices()
    private val opened = mutableListOf<String>()

    private fun show() = compose.setContent {
        LittleHeroesTheme {
            Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                ScreenTimePage(
                    family,
                    onBack = {},
                    onBedtime = { opened += "bedtime" },
                    onTabletInternet = { opened += "internet" },
                )
            }
        }
    }

    private fun picture(name: String) {
        compose.waitForIdle()
        compose.assertFits(name)
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun minutesAreAddedAndGamesPaused() {
        show()
        compose.onNodeWithText("Juniper can play 45 more minutes").assertIsDisplayed()
        compose.onNodeWithText("15 of 60 minutes used today · Saved up: 45").assertIsDisplayed()
        picture("screen-time")
        compose.onNodeWithContentDescription("15 more minutes for Juniper").performClick()
        compose.onNodeWithText("15 of 60 minutes used today · Saved up: 60").assertIsDisplayed()
        compose.onNodeWithText("Pause games now").performClick()
        compose.onNodeWithText("Juniper's games are paused").assertIsDisplayed()
        compose.onNodeWithText("The 60 minutes left are kept").assertIsDisplayed()
        picture("screen-time-paused")
        compose.onNodeWithText("Let Juniper play again").performClick()
        assertEquals(listOf("addMinutes hero_1 15", "setPaused hero_1 true", "setPaused hero_1 false"), family.calls)
    }

    @Test
    fun rulesAreSavedForThePickedKid() {
        show()
        compose.onNodeWithText("Otis").performClick()
        compose.onNodeWithText("Save").assertIsNotEnabled()
        compose.onNodeWithText("90").performScrollTo().performClick()
        compose.onNodeWithText("3 min").performScrollTo().performClick()
        compose.onNode(hasSetTextAction()).performScrollTo().performTextInput("Time for a book")
        picture("screen-time-rules")
        compose.onNodeWithText("Save").assertIsEnabled().performClick()
        compose.onNodeWithText("Saved.").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("90").performScrollTo().assertIsSelected()
        assertEquals(listOf("setRules hero_2 90 3 Time for a book"), family.calls)
    }

    @Test
    fun otherSettingsOpenTheirOwnPages() {
        show()
        compose.onNodeWithText("Bedtime").performScrollTo().performClick()
        compose.onNodeWithText("Tablet internet").performScrollTo().performClick()
        compose.onNodeWithText("Rex's bedtime").assertDoesNotExist()
        assertEquals(listOf("bedtime", "internet"), opened)
    }

    @Test
    fun aChangeThatFailsSaysSo() {
        show()
        family.failWith = Reason.Cancelled
        compose.onNodeWithText("Pause games now").performClick()
        compose.onNodeWithText("Nothing changed. Enter your PIN to make changes.").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Juniper can play 45 more minutes").performScrollTo().assertIsDisplayed()
    }

    @Test
    fun itFitsATabletOnItsSideAndLargeTextOnASmallPhone() {
        RuntimeEnvironment.setQualifiers("w1280dp-h800dp-land-mdpi")
        show()
        compose.onNodeWithText("Pause games now").assertIsDisplayed()
        picture("screen-time-wide")
        RuntimeEnvironment.setQualifiers("w320dp-h568dp-xhdpi")
        RuntimeEnvironment.setFontScale(2f)
        compose.activityRule.scenario.recreate()
        show()
        picture("screen-time-large")
        compose.onNodeWithText("Pause games now").performScrollTo().assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = PHONE, fontScale = 2f)
    fun largestText() = minutesAreAddedAndGamesPaused()

    @Test
    @Config(qualifiers = WIDE_PHONE)
    fun widerPhone() = minutesAreAddedAndGamesPaused()
}

private const val WIDE_PHONE = "w411dp-h914dp-xhdpi"
