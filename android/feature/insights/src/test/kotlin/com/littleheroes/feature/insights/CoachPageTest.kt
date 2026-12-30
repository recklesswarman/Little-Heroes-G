package com.littleheroes.feature.insights

import com.littleheroes.core.testing.assertFits
import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.data.Reason
import org.junit.Assert.assertEquals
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
class CoachPageTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val family = FakeHeroServices()

    private fun show(ask: Boolean = false) = compose.setContent {
        LittleHeroesTheme {
            Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                if (ask) AskPage(family, {}) else CoachingPage(family, {}, onAsk = {})
            }
        }
    }

    private fun picture(name: String) {
        compose.waitForIdle()
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
        compose.assertFits(name)
    }

    @Test
    fun nothingIsSentUntilTheParentAsks() {
        show()
        compose.onNodeWithText("Write it").assertIsDisplayed()
        assertEquals(emptyList<String>(), family.calls)
        compose.onNodeWithText("Juniper").performClick()
        compose.onNodeWithText("Write it").performScrollTo().performClick()
        compose.onNodeWithText("Start the bedtime routine 10 minutes earlier.").performScrollTo().assertIsDisplayed()
        picture("coaching")
        compose.onNodeWithContentDescription("Add habit: Bedtime rest").performScrollTo().performClick()
        compose.onNodeWithContentDescription("Add reward: Family story night").performScrollTo().performClick()
        assertEquals(listOf("writeCoaching hero_1 0", "addFocusHabit hero_1 bedtime_rest"), family.calls.take(2))
        assertEquals(3, family.calls.size)
    }

    @Test
    fun noAnswerIsSaidPlainly() {
        show()
        family.failWith = Reason.Unknown
        compose.onNodeWithText("Write it").performScrollTo().performClick()
        compose.onNodeWithText("The AI didn't answer. Try again later.").performScrollTo().assertIsDisplayed()
    }

    @Test
    fun aTypedQuestionIsAnswered() {
        show(ask = true)
        compose.onNode(hasSetTextAction()).performTextInput("Streaks?")
        compose.onNodeWithText("Ask").performClick()
        compose.onNodeWithText("Juniper has 5 days in a row and Otis has 3.").performScrollTo().assertIsDisplayed()
        picture("ask")
        assertEquals(listOf("ask Streaks?"), family.calls)
    }

    @Test
    @Config(qualifiers = PHONE, fontScale = 2f)
    fun largestText() = aTypedQuestionIsAnswered()
}
