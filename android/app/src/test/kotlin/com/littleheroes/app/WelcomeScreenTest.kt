package com.littleheroes.app

import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Runs the real app start on Android 16 and 17, the versions the family uses. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = PHONE)
class WelcomeScreenTest {
    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    @Test
    fun aKidDeviceCanBePickedAndUndone() {
        compose.onNodeWithText("A kid").assertHeightIsAtLeast(48.dp).performClick()
        compose.onNodeWithText("This will be a kid's device").assertIsDisplayed()
        compose.onNodeWithText("Go back").performClick()
        compose.onNodeWithText("Who uses this device?").assertIsDisplayed()
    }

    @Test
    fun theSystemBackButtonReturnsToTheQuestion() {
        compose.onNodeWithText("A parent").performClick()
        compose.onNodeWithText("This will be a parent's device").assertIsDisplayed()
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.onNodeWithText("Who uses this device?").assertIsDisplayed()
    }

    @Test
    fun theAnswerSurvivesARotation() {
        compose.onNodeWithText("A kid").performClick()
        compose.activityRule.scenario.recreate()
        compose.onNodeWithText("This will be a kid's device").assertIsDisplayed()
    }

    @Test
    fun phoneShowsBothChoices() = assertBothChoicesFit("phone")

    @Test
    @Config(qualifiers = TABLET)
    fun tabletShowsBothChoices() = assertBothChoicesFit("tablet")

    @Test
    @Config(qualifiers = PHONE, fontScale = 1.5f)
    fun largeTextShowsBothChoices() = assertBothChoicesFit("phone-large-text")

    private fun assertBothChoicesFit(name: String) {
        compose.onNodeWithText("A kid").assertIsDisplayed()
        compose.onNodeWithText("A parent").assertIsDisplayed()
        savePicture(name)
    }

    /** Pictures for people to look at, in app/build/screenshots. They are not compared. */
    private fun savePicture(name: String) {
        val file = File("build/screenshots/welcome-$name.png").apply { parentFile?.mkdirs() }
        val bitmap = compose.onRoot().captureToImage().asAndroidBitmap()
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
}

private const val PHONE = "w411dp-h914dp-xhdpi"
private const val TABLET = "w1280dp-h800dp-land-xhdpi"
