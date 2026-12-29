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
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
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
class SkillsPageTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val family = FakeHeroServices()

    private fun show() = compose.setContent {
        LittleHeroesTheme {
            Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) { LearningSkillsPage(family, {}) }
        }
    }

    private fun picture(name: String) {
        compose.waitForIdle()
        compose.assertFits(name)
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun theWebsListAndLevelsComeWithTheApp() {
        assertTrue(SchoolSkills.standards.size > 30)
        assertTrue(SchoolSkills.standards.any { it.isReading } && SchoolSkills.standards.any { !it.isReading })
        assertTrue(LearningLevel.entries.all { SchoolSkills.fitting(it) > 0 })
    }

    @Test
    fun learnedSkillsAreCountedForThePickedKid() {
        show()
        val all = SchoolSkills.standards.size
        compose.onNodeWithText("2 of $all skills learned").assertIsDisplayed()
        picture("skills")
        compose.onNodeWithText("Otis").performClick()
        compose.onNodeWithText("0 of $all skills learned").assertIsDisplayed()
    }

    @Test
    @Config(qualifiers = PHONE, fontScale = 2f)
    fun largestText() = learnedSkillsAreCountedForThePickedKid()
}
