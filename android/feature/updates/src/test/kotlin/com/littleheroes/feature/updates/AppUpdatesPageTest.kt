package com.littleheroes.feature.updates

import android.graphics.Bitmap
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.littleheroes.core.data.AppRelease
import com.littleheroes.core.data.InstallPermission
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.UpdateProblem
import com.littleheroes.core.data.UpdateStep
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.core.testing.assertReachable
import kotlinx.coroutines.flow.update
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.time.Instant
import java.util.TimeZone

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = "w411dp-h914dp-xhdpi")
class AppUpdatesPageTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val family = FakeHeroServices()
    private val news = listOf("Home screen widgets for you and the kids", "Spelling Words for the kids")
    private val three = AppRelease(3, 45_300_000, "a", Instant.parse("2026-12-30T18:00:00Z"), news)
    private var backs = 0

    @Before
    fun theSameDaysEverywhere() = TimeZone.setDefault(TimeZone.getTimeZone("UTC"))

    private fun show(step: UpdateStep = UpdateStep.None) {
        compose.setContent {
            LittleHeroesTheme {
                Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) { AppUpdatesPage(family, { backs++ }) }
            }
        }
        compose.waitForIdle()
        becomes(step)
    }

    private fun becomes(step: UpdateStep) {
        family.appUpdate.update { it.copy(step = step) }
        compose.waitForIdle()
    }

    private fun words(text: String) = compose.onNodeWithText(text)
    private fun tap(text: String) {
        words(text).performScrollTo().performClick()
        compose.waitForIdle()
    }

    private fun picture(name: String) {
        compose.assertReachable(name)
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        file.outputStream().use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun aNewVersionIsDownloadedAndInstalled() {
        family.newestRelease = three
        show()
        words("Version 3 is ready").assertIsDisplayed()
        words("December 30, 45 MB").assertIsDisplayed()
        words("Spelling Words for the kids").assertIsDisplayed()
        words("On this phone").assertExists()
        words("Version 2").assertExists()
        picture("updates-new")
        tap("Download")
        words("Getting version 3").assertIsDisplayed()
        becomes(UpdateStep.Downloading(27_200_000))
        words("27 of 45 MB").assertExists()
        words("60%").assertExists()
        picture("updates-downloading")
        becomes(UpdateStep.Ready)
        words("Ready to install").assertIsDisplayed()
        words("Android may ask “Update this app?” first. Tap Update.").assertExists()
        picture("updates-ready")
        tap("Install")
        words("Later").assertIsNotEnabled()
        assertEquals(listOf("lookForUpdate", "downloadUpdate", "installUpdate"), family.calls)
    }

    @Test
    fun cancelGoesBackToTheNewVersion() {
        family.newestRelease = three
        show(UpdateStep.Downloading(1))
        tap("Cancel")
        words("Version 3 is ready").assertIsDisplayed()
        assertEquals("cancelUpdate", family.calls.last())
    }

    @Test
    fun androidsPermissionIsAskedOnlyWhenItIsMissing() {
        family.newestRelease = three
        family.installPermission = InstallPermission.NotYet
        show(UpdateStep.Ready)
        words("Allow it once").assertIsDisplayed()
        words("Version 3 is downloaded and waits here.").assertExists()
        picture("updates-allow")
        tap("Open settings")
        val opened = shadowOf(compose.activity).nextStartedActivity
        assertEquals(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, opened.action)
        assertEquals("package:${compose.activity.packageName}", opened.dataString)
        tap("Not now")
        assertEquals(1, backs)
    }

    @Test
    fun aChildsAccountSaysWhatTheParentHasToDo() {
        family.newestRelease = three
        family.installPermission = InstallPermission.Blocked
        show(UpdateStep.Ready)
        words("Installing is turned off").assertIsDisplayed()
        words("Allow apps from unknown sources for this phone.").assertExists()
        words("Install").assertDoesNotExist()
        picture("updates-blocked")
    }

    @Test
    fun theNewestVersionCanLookAgain() {
        family.newestRelease = three.copy(version = 2)
        show()
        words("You have the newest version").assertIsDisplayed()
        words("What’s new").assertExists()
        picture("updates-newest")
        family.newestRelease = null
        tap("Check again")
        words("What’s new").assertDoesNotExist()
        words("When there is a new version, More tells you.").assertExists()
        assertEquals(listOf("lookForUpdate", "lookForUpdate"), family.calls)
    }

    @Test
    fun aStoppedDownloadSaysThatNothingChanged() {
        family.newestRelease = three
        show(UpdateStep.Stopped(UpdateProblem.ConnectionLost))
        words("The download stopped").assertIsDisplayed()
        words("The connection was lost").assertExists()
        words("Nothing changed on this phone. Your app works as before.").assertExists()
        picture("updates-stopped")
        tap("Try again")
        assertEquals("downloadUpdate", family.calls.last())
        for ((why, text) in mapOf(
            UpdateProblem.NoAnswer to "The server didn’t answer",
            UpdateProblem.NoRoom to "There isn’t enough free space",
            UpdateProblem.CheckFailed to "The file wasn’t right, so it was deleted",
            UpdateProblem.NotInstalled to "The update wasn’t installed",
        )) {
            becomes(UpdateStep.Stopped(why))
            words(text).assertExists()
        }
    }

    @Test
    fun withoutAConnectionItSaysSo() {
        family.failWith = Reason.Offline
        show()
        words("Can’t look for a new version").assertIsDisplayed()
        words("There is no connection").assertExists()
        family.failWith = null
        tap("Check again")
        words("You have the newest version").assertIsDisplayed()
        compose.onNodeWithContentDescription("Back").performClick()
        assertEquals(1, backs)
    }

    @Test
    @Config(sdk = [36], qualifiers = "w1280dp-h800dp-land-xhdpi")
    fun aTabletSaysTablet() {
        family.newestRelease = three
        show()
        words("On this tablet").assertExists()
        picture("updates-tablet")
    }

    @Test
    @Config(sdk = [36], qualifiers = "w360dp-h780dp-xhdpi", fontScale = 2f)
    fun veryLargeTextFits() {
        family.newestRelease = three
        show()
        words("Download").performScrollTo().assertIsDisplayed()
        picture("updates-large-text")
    }
}
