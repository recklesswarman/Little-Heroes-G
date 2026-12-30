package com.littleheroes.feature.gifts

import android.graphics.Bitmap
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.performClick
import com.littleheroes.core.data.Gift
import com.littleheroes.core.data.KidProfile
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.StudioKind
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidNavigator
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.testing.assertReachable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w411dp-h914dp-xhdpi")
class GiftNoteTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val family = FakeHeroServices()

    private var opened: KidPlace? = null
    private val nav = object : KidNavigator {
        override fun open(place: KidPlace) {
            opened = place
        }
        override fun back() = Unit
        override fun isReady(area: KidArea) = true
        override fun openParents() = Unit
    }
    private val visor = Gift("crate_1", "visor", StudioKind.PetGear, "Star Visor", "It helps you see in the dark.", "/assets/rewards/boots_rocket_jump.svg", "Wow, look at me!", "Mom & Dad")

    private fun open() {
        compose.setContent { LittleHeroesTheme { Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) { Column { GiftNote(KidScope(family, KidProfile("hero_1", "Juniper"), nav)) } } } }
        compose.waitForIdle()
    }

    private fun shown(text: String) = compose.onNodeWithText(text).assertIsDisplayed()
    private fun gone(text: String) = compose.onNodeWithText(text).assertDoesNotExist()
    private fun press(text: String) = compose.onNodeWithText(text).performClick().also { compose.waitForIdle() }

    private fun savePicture(name: String, isWindow: Boolean = true) {
        compose.assertReachable(name)
        repeat(8) {
            Thread.sleep(60)
            shadowOf(Looper.getMainLooper()).idle()
            compose.waitForIdle()
        }
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { (if (isWindow) compose.onNode(isDialog()) else compose.onNode(isRoot())).captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun opensTheBox(shape: String) {
        family.gifts.waiting.value = listOf(visor)
        open()
        gone("Star Visor")
        savePicture("gift-$shape-1-note", isWindow = false)
        press("A surprise for you!")
        savePicture("gift-$shape-2-box")
        press("Open it")
        shown("Star Visor")
        shown("“Wow, look at me!”")
        savePicture("gift-$shape-3-open")
        press("See it on my pet")
        assertEquals(KidPlace(KidArea.Pets), opened)
        gone("Star Visor")
        gone("A surprise for you!")
    }

    @Test
    @Config(qualifiers = "w800dp-h1280dp-port-mdpi")
    fun opensTheBoxOnATallTablet() = opensTheBox("tall")

    @Test
    @Config(qualifiers = "w1280dp-h800dp-land-mdpi")
    fun opensTheBoxOnAWideTablet() = opensTheBox("wide")

    @Test
    fun aBoxThatCantOpenWaits() {
        family.gifts.waiting.value = listOf(visor)
        family.failWith = Reason.Offline
        open()
        press("A surprise for you!")
        press("Open it")
        shown("There's no internet right now. Your gift waits for you!")
        press("Later")
        shown("A surprise for you!")
        assertTrue(family.gifts.waiting.value.isNotEmpty())
    }

    @Test
    fun aPageThatShowsTheGoalsSaysItOnce() {
        family.gifts.waiting.value = listOf(visor.copy(isForGoal = true))
        compose.setContent { LittleHeroesTheme { Column { GiftNote(KidScope(family, KidProfile("hero_1", "Juniper"), nav), withGoals = false) } } }
        gone("A surprise for you!")
        family.gifts.waiting.value += visor
        compose.waitForIdle()
        shown("A surprise for you!")
    }
}
