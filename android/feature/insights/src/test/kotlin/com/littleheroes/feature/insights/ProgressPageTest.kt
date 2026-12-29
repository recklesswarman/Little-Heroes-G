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
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.littleheroes.core.data.Records
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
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
class ProgressPageTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val family = FakeHeroServices()

    private fun show() = compose.setContent {
        LittleHeroesTheme {
            Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) { ProgressPage(family, {}, onActivity = {}) }
        }
    }

    private fun picture(name: String) {
        compose.waitForIdle()
        compose.assertFits(name)
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun daysBeforeTheFirstRecordHaveNoNumber() {
        val progress = family.records.value.progress(null, 7)
        // The oldest record is four days old.
        assertEquals(listOf(null, null, 0, 13, 0, 38, 38), progress.days.map { it.percent })
        assertEquals((10 + 5 + 5 + 10 + 5 + 10 + 20) * 2L, progress.earnedMinutes)
        assertEquals(125L, progress.points)
        assertEquals(5, progress.streak)
        assertEquals(40, progress.usedToday)
    }

    @Test
    fun minutesOfEarlierDaysAreWhatWasKept() {
        val records = family.records.value
        // Juniper's minutes are kept for four days, Otis's for three.
        assertEquals(listOf(null, null, 0, 60, 0, 60, 40), records.progress(null, 7).played.map { it.minutes })
        assertEquals(listOf(null, null, null, 0, 0, 20, 25), records.progress("hero_2", 7).played.map { it.minutes })
    }

    @Test
    fun aFamilyWithNoRecordsHasOnlyDashes() {
        val records = family.records.value
        val progress = Records(records.kids, emptyList(), records.today).progress("hero_2", 30)
        assertEquals(List(30) { null }, progress.days.map { it.percent })
        assertEquals(0L, progress.earnedMinutes)
    }

    @Test
    fun oneKidCanBePicked() {
        show()
        compose.onNodeWithText("125").assertIsDisplayed()
        picture("progress")
        compose.onNodeWithText("Otis").performClick()
        compose.onNodeWithText("40").assertIsDisplayed()
        compose.onNodeWithText("Used today: 25 minutes of 45 allowed.").performScrollTo().assertIsDisplayed()
        compose.onNodeWithContentDescription("20 minutes", substring = true).performScrollTo().assertIsDisplayed()
        picture("progress-minutes")
        compose.onNodeWithText("Last 30 days").performScrollTo().performClick()
        compose.onNodeWithText("Activity").performScrollTo()
        picture("progress-month")
    }

    @Test
    @Config(qualifiers = PHONE, fontScale = 2f)
    fun largestText() = oneKidCanBePicked()
}
