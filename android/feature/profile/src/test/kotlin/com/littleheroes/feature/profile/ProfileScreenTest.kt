package com.littleheroes.feature.profile

import android.Manifest
import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.littleheroes.core.camera.CameraState
import com.littleheroes.core.camera.PhotoCamera
import com.littleheroes.core.data.ItemUse
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidNavigator
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.testing.assertReachable
import java.io.File
import java.io.IOException
import kotlinx.coroutines.flow.update
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = "w1172dp-h776dp-land-mdpi")
class ProfileScreenTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val services = FakeHeroServices().apply {
        kidShop.shop.update { shop -> shop.copy(items = shop.items.map { if (it.use == ItemUse.Look) it.copy(isOwned = true) else it }) }
    }
    private val opened = mutableListOf<KidPlace>()
    private var backs = 0
    private var parents = 0
    private var details = 0
    private val nav = object : KidNavigator {
        override fun open(place: KidPlace) {
            opened += place
        }
        override fun back() {
            backs++
        }
        override fun isReady(area: KidArea) = true
        override fun openParents() {
            parents++
        }
        override fun openMyDetails() {
            details++
        }
    }
    private val scope = KidScope(services, services.kid.juniper, nav)

    private var snapshot: Bitmap? = Bitmap.createBitmap(800, 600, Bitmap.Config.ARGB_8888).apply { eraseColor(0xFF8A5A2B.toInt()) }
    private val camera = object : PhotoCamera {
        override val state = CameraState.Ready

        @Composable
        override fun Viewfinder(modifier: Modifier) = Box(modifier.background(Color(0xFF33414D)))
        override suspend fun takePhoto() = snapshot ?: throw IOException()
    }

    private fun show(picture: String? = null, page: @Composable () -> Unit = { ProfileScreen(scope) }) {
        // Not the rule's own, which takes only one page in a test.
        compose.activityRule.scenario.onActivity {
            it.setContent { LittleHeroesTheme { Surface(Modifier.fillMaxSize()) { page() } } }
        }
        compose.waitForIdle()
        if (picture != null) savePicture(picture)
    }

    private fun savePicture(name: String, isInDialog: Boolean = false) {
        compose.assertReachable(name)
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { (if (isInDialog) compose.onNode(isDialog()) else compose.onNode(isRoot())).captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun tap(text: String) {
        compose.onNodeWithText(text).performClick()
        compose.waitForIdle()
    }

    private fun waitForFaces() = compose.waitUntil(60_000) { compose.onAllNodesWithContentDescription("face 1", substring = true).fetchSemanticsNodes().isNotEmpty() }

    @Test
    fun wideTablet() = assertProfile("profile-wide")

    @Test
    @Config(qualifiers = "w800dp-h1160dp-port-mdpi")
    fun tallTablet() = assertProfile("profile-tall")

    private fun assertProfile(picture: String) {
        show(picture)
        compose.onNodeWithText("Little Hero Adventurer").assertIsDisplayed()
        compose.onNodeWithText("5 days in a row").assertIsDisplayed()
        compose.onNodeWithText("Medium, ages 5 to 6").assertIsDisplayed()
        compose.onNodeWithText("T-Rex, level 7").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Medium, level 6").assertExists()
        compose.onNodeWithText("He loves running with high knees and cheering for heroes.").assertExists()
        compose.onNodeWithText("more coins for active play", substring = true).assertExists()
        for ((button, place) in listOf("Use a photo" to "photo", "Design your hero" to "design", "Ready-made pictures" to "ready")) {
            compose.onNodeWithText(button).performScrollTo().performClick()
            assertEquals(KidPlace(KidArea.Profile, place), opened.last())
        }
        compose.onNodeWithText("More looks in the shop").performScrollTo().performClick()
        assertEquals(KidPlace(KidArea.Shop), opened.last())
        compose.onNodeWithText("Change my details").performScrollTo().performClick()
        compose.onNodeWithText("Parents and settings").performScrollTo().performClick()
        assertEquals(1 to 1, details to parents)
    }

    @Test
    fun anotherKidPlaysWithoutAPin() {
        show()
        compose.onNodeWithText("Easy, level 3").performScrollTo().performClick()
        assertTrue("choose hero_2" in services.calls)
        assertEquals(0, parents)
    }

    @Test
    fun aLookIsWorn() {
        show()
        compose.onNodeWithText("Frostpeak Guardian").performScrollTo().performClick()
        compose.waitForIdle()
        savePicture("profile-look")
        assertTrue("${services.calls}", services.calls.any { "theme_frostpeak_guardian" in it })
    }

    @Test
    fun heroGearIsWorn() {
        services.kidShop.shop.update { shop ->
            val cowl = shop.items.single { it.id == "cowl_hero" }
            shop.copy(items = shop.items + cowl.copy(id = "toy3d_gear_firefighter_helmet", title = "Firefighter Helmet", xpPercent = 5))
        }
        show()
        // The older gear's bonus is only words, so it isn't named.
        compose.onNodeWithText("+20% Defense & Focus").assertDoesNotExist()
        compose.onNodeWithText("+5% XP", useUnmergedTree = true).assertExists()
        compose.onNodeWithText("Hero Guardian Cowl").performScrollTo().performClick()
        compose.waitForIdle()
        savePicture("profile-gear")
        assertTrue("${services.calls}", services.calls.any { "cowl_hero" in it })
        compose.onNodeWithContentDescription("Wearing: Hero Guardian Cowl").assertExists()
    }

    @Test
    fun anotherPetComesAlong() {
        show()
        tap("Switch pet")
        savePicture("profile-pets", isInDialog = true)
        compose.onAllNodes(isDialog()).assertCountEquals(1)
        tap("Sparky")
        compose.onAllNodes(isDialog()).assertCountEquals(0)
        assertTrue("${services.calls}", services.calls.any { "pick" in it && "9" in it })
    }

    @Test
    fun aFaceIsPickedAndUsed() {
        show { DesignPage(scope) }
        waitForFaces()
        compose.onAllNodesWithText("Use this face").assertCountEquals(0)
        compose.onNodeWithContentDescription("Adventurer face 4").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Adventurer face 4").assertIsSelected()
        savePicture("design-wide")
        compose.onNodeWithText("Is this you, Juniper?").assertIsDisplayed()
        tap("Use this face")
        assertTrue("setPicture data:image/svg+xml;base64, adventurer" in services.calls)
        assertEquals(1, backs)
    }

    @Test
    @Config(qualifiers = "w800dp-h1160dp-port-mdpi")
    fun otherStylesAndNewFaces() {
        show { DesignPage(scope) }
        waitForFaces()
        for (style in listOf("Big Smile", "Fun Emoji", "Pixel", "Robot")) {
            tap(style)
            waitForFaces()
            compose.waitForIdle()
            savePicture("design-${style.lowercase().replace(' ', '-')}")
        }
        compose.onNodeWithText("Art: \"Bottts\" by Pablo Stanley, free for personal use, made with DiceBear.").assertIsDisplayed()
        tap("New faces")
        waitForFaces()
    }

    @Test
    fun aReadyMadePictureIsUsedAtOnce() {
        show("ready-wide") { ReadyPage(scope) }
        tap("Super Pup")
        assertTrue("setPicture assets/avatars/super-pup.s null" in services.calls)
        assertEquals(1, backs)
    }

    @Test
    fun aPhotoOnlyGoesAwayAfterAQuestion() {
        services.kid.profile.setPicture("data:image/jpeg;base64,AAAA")
        services.calls.clear()
        show { ReadyPage(scope) }
        compose.onNodeWithText("You have a photo now. Tap a picture to swap it.").assertIsDisplayed()
        tap("Soaring Falcon Ranger")
        savePicture("ready-swap", isInDialog = true)
        tap("Keep my photo")
        assertEquals(emptyList<String>(), services.calls.filter { "setPicture" in it })
        tap("Soaring Falcon Ranger")
        tap("Swap it")
        assertEquals(1, services.calls.count { "setPicture" in it })
    }

    @Test
    fun aPhotoIsTakenSeenAndUsed() {
        shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(Manifest.permission.CAMERA)
        show("photo-choose") { PhotoPage(scope, camera) }
        tap("Take a photo")
        tap("Take the photo")
        compose.waitUntil(60_000) { compose.onAllNodesWithText("Does this look good?").fetchSemanticsNodes().isNotEmpty() }
        savePicture("photo-check")
        assertTrue(services.calls.none { "setPicture" in it })
        tap("Use this photo")
        // The page closes on the main thread, which only runs here when it is told to.
        compose.waitUntil(60_000) { compose.waitForIdle(); backs == 1 }
        assertTrue("setPicture data:image/jpeg;base64,/9j null" in services.calls)
    }

    @Test
    fun aPhotoThatDoesNotOpenChangesNothing() {
        shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(Manifest.permission.CAMERA)
        snapshot = null
        show { PhotoPage(scope, camera) }
        tap("Take a photo")
        tap("Take the photo")
        compose.onNodeWithText("That photo didn't open.", substring = true).assertIsDisplayed()
        assertTrue(services.calls.none { "setPicture" in it })
    }

    @Test
    @Config(qualifiers = "w360dp-h640dp-port-mdpi", fontScale = 1.5f)
    fun smallScreenWithLargeText() {
        show("profile-small-large-text")
        compose.onNodeWithText("Parents and settings").performScrollTo().assertIsDisplayed()
        compose.onAllNodesWithText("Juniper").onFirst().assertExists()
    }

    /** One page: it only moves up and down, and nothing scrolls inside it. */
    private fun assertOnePage() {
        compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.HorizontalScrollAxisRange)).assertCountEquals(0)
        val pages = compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange)).fetchSemanticsNodes().size
        assertTrue("$pages parts scroll", pages <= 1)
    }

    private fun onAPhone(shape: String) {
        assertProfile("profile-$shape")
        assertOnePage()
        show("design-$shape") { DesignPage(scope) }
        assertOnePage()
        show("ready-$shape") { ReadyPage(scope) }
        assertOnePage()
        show("photo-$shape") { PhotoPage(scope, camera) }
        assertOnePage()
    }

    @Test
    @Config(sdk = [36], qualifiers = "w360dp-h792dp-port-mdpi")
    fun aPhoneShowsOnePage() = onAPhone("phone")

    @Test
    @Config(sdk = [36], qualifiers = "w411dp-h914dp-port-mdpi")
    fun aLargerPhoneShowsOnePage() = onAPhone("large-phone")

    @Test
    @Config(sdk = [36], qualifiers = "w792dp-h360dp-land-mdpi")
    fun aPhoneOnItsSideShowsOnePage() = onAPhone("phone-side")
}
