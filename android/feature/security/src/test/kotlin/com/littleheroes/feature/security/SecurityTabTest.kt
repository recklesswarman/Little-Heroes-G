package com.littleheroes.feature.security

import com.littleheroes.core.testing.assertFits
import android.content.ClipboardManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Bundle
import android.os.Parcel
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
import androidx.test.platform.app.InstrumentationRegistry
import com.littleheroes.core.data.Bedtime
import com.littleheroes.core.data.FamilyDevice
import com.littleheroes.core.data.Passkey
import com.littleheroes.core.data.Reason
import com.littleheroes.core.design.LittleHeroesTheme
import java.io.File
import java.time.LocalTime
import java.util.Collections
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowDialog

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = PHONE)
class SecurityTabTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val family = TestFamily()
    private val phone = FakePasskeys()
    private var alerts: Boolean? = true

    private fun show() = compose.setContent {
        rememberSaveable { SAVED_MARK }
        LittleHeroesTheme {
            Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                SecurityPages(family, phone, { family.time }, { alerts })
            }
        }
    }

    private fun tap(text: String) = compose.onNodeWithText(text).performScrollTo().performClick()
    private fun tapNamed(name: String) = compose.onNodeWithContentDescription(name).performScrollTo().performClick()
    private fun back() = compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
    private fun tapInDialog(text: String) = compose.onNode(hasText(text) and hasAnyAncestor(isDialog())).performClick()
    private val isSecret
        get() = compose.runOnIdle { compose.activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0 }

    /** What an accessibility service is handed for the page, read from the real nodes. */
    private fun handedToServices(): String {
        val nodes = compose.onAllNodes(SemanticsMatcher("below the root") { it.parent != null }, useUnmergedTree = true)
            .fetchSemanticsNodes()
        return compose.runOnUiThread {
            nodes.mapNotNull { (it.root as ViewRootForTest).view.accessibilityNodeProvider.createAccessibilityNodeInfo(it.id) }
                .joinToString("\n") { listOf(it.text, it.hintText, it.error, it.stateDescription, it.contentDescription).joinToString("|") }
        }
    }

    @Test
    fun fingerprintUnlockTurnsOnAndOff() {
        show()
        compose.onNodeWithText("Fingerprint unlock").assertIsOff().performClick()
        compose.onNodeWithText("Fingerprint unlock").assertIsOn().performClick()
        compose.onNodeWithText("Turn off fingerprint unlock?").assertIsDisplayed()
        compose.onNodeWithText("If the website or another device uses the same one", substring = true).assertIsDisplayed()
        picture("security-fingerprint-off")
        compose.onNodeWithText("Cancel").performClick()
        compose.onNodeWithText("Fingerprint unlock").assertIsOn().performClick()
        tapInDialog("Turn off")
        compose.onNodeWithText("Fingerprint unlock").assertIsOff()
    }

    @Test
    fun aRefusedPasskeySaysThePinStillWorks() {
        phone.problem = PasskeyProblem.Refused
        show()
        compose.onNodeWithText("Fingerprint unlock").performClick().assertIsOff()
        compose.onNodeWithText("Fingerprint unlock isn't available yet. Your PIN still works.").assertIsDisplayed()
        picture("security-refused")
        compose.onNodeWithText("Close").performClick()
        compose.onNodeWithText("Fingerprint unlock isn't available yet. Your PIN still works.").assertDoesNotExist()
    }

    @Test
    fun loggingOutNamesTheDeviceAndSaysWhatHappens() {
        show()
        tapNamed("Sign out Galaxy Tab S10")
        compose.onNodeWithText("Sign out Galaxy Tab S10?").assertIsDisplayed()
        compose.onNodeWithText("stays blocked", substring = true).assertIsDisplayed()
        picture("security-log-out")
        compose.onNodeWithText("Cancel").performClick()
        assertFalse(family.fake.calls.any { it.startsWith("signOutDevice") })
        tapNamed("Sign out Galaxy Tab S10")
        tapInDialog("Sign out")
        compose.onNodeWithText("Galaxy Tab S10 is signed out.").assertIsDisplayed()
        // The phone in the parent's hand can't be logged out here.
        compose.onNodeWithContentDescription("Sign out OnePlus 13").assertDoesNotExist()
    }

    @Test
    fun otherPasskeysCanBeRemoved() {
        family.existing = listOf(Passkey("old", "Old phone", family.fake.now))
        show()
        tapNamed("Remove the passkey for Old phone")
        tapInDialog("Remove")
        compose.onNodeWithText("Old phone").assertDoesNotExist()
    }

    @Test
    fun aNewPinIsSavedAndNeverKeptOrShown() {
        show()
        tapNamed("Change parent PIN")
        assertTrue(isSecret)
        compose.onNodeWithText("New PIN").performTextInput("7391")
        compose.onNodeWithText("New PIN again").performTextInput("7392")
        tap("Save PIN")
        compose.onNodeWithText("The PINs don't match. Type it again.").assertIsDisplayed()
        handedToServices().let {
            assertFalse("7391" in it)
            assertFalse("7392" in it)
            assertTrue("\u2022\u2022\u2022\u2022" in it)
        }
        compose.onNodeWithText("New PIN again").performTextInput("7391")
        tap("Save PIN")
        compose.onNodeWithText("Your new PIN is saved.").assertIsDisplayed()
        assertFalse(isSecret)
        assertFalse(family.fake.calls.any { "7391" in it })
    }

    @Test
    fun thePairingCodesAreOnlyForScreenReaders() {
        show()
        tap("Pair a device")
        compose.onNodeWithText("kJ8a", useUnmergedTree = true).assertExists()
        // The test asks as a service that isn't a screen reader.
        handedToServices().let {
            assertTrue("Copy" in it)
            assertFalse("k J 8 a" in it)
            assertFalse("kJ8a" in it)
        }
    }

    @Test
    fun aTypedPinIsNotInTheSavedState() {
        show()
        tapNamed("Change parent PIN")
        compose.onNodeWithText("New PIN").performTextInput("7391")
        assertSavedWithout("7391")
    }

    @Test
    fun aPairingCodeIsNotInTheSavedState() {
        show()
        tap("Pair a device")
        compose.onNodeWithText("kJ8a", useUnmergedTree = true).assertExists()
        assertSavedWithout("kJ8a")
    }

    @Test
    fun onlyDigitsFitInThePin() {
        show()
        tapNamed("Change parent PIN")
        compose.onNodeWithText("New PIN").performTextInput("73")
        compose.onNodeWithText("New PIN").performTextInput("a")
        compose.onNodeWithText("New PIN again").performTextInput("73")
        tap("Save PIN")
        compose.onNodeWithText("Use 4 to 8 digits").assertIsDisplayed()
    }

    @Test
    fun aTypedPinIsForgottenOnLeaving() {
        show()
        tapNamed("Change parent PIN")
        compose.onNodeWithText("New PIN").performTextInput("7391")
        back()
        compose.waitForIdle()
        assertFalse(isSecret)
        tapNamed("Change parent PIN")
        compose.onNodeWithText("New PIN again").performTextInput("7391")
        tap("Save PIN")
        compose.onNodeWithText("Use 4 to 8 digits").assertIsDisplayed()
    }

    @Test
    fun theCodeCountsDownIsReplacedAndCopiedAsASecret() {
        show()
        tap("Pair a device")
        assertTrue(isSecret)
        runBlocking { family.unlock.unlockWithPin("1234") }
        compose.onNodeWithContentDescription("Runs out in 15 minutes").performScrollTo().assertIsDisplayed()
        tapNamed("Copy pairing code")
        val clip = compose.activity.getSystemService(ClipboardManager::class.java).primaryClip!!
        assertEquals("kJ8aZxQ0-lIwB7mR_t2V01", clip.getItemAt(0).text)
        assertTrue(clip.description.extras.getBoolean("android.content.extra.IS_SENSITIVE"))

        family.time = family.time.plusSeconds(14 * 60 + 30)
        compose.mainClock.advanceTimeBy(1_100)
        compose.onNodeWithContentDescription("Runs out in less than a minute").assertExists()
        family.time = family.time.plusSeconds(31)
        compose.mainClock.advanceTimeBy(1_100)
        compose.onNodeWithText("The last code ran out. This is a new one.").performScrollTo().assertIsDisplayed()
        back()
        compose.waitForIdle()
        assertFalse(isSecret)
    }

    @Test
    fun bedtimeWordsFollowTheChosenTimes() {
        runBlocking { family.security.setBedtime(Bedtime(true, LocalTime.of(20, 30), LocalTime.of(6, 0))) }
        show()
        compose.onNodeWithText("Bedtime is 8:30\u00A0PM to 6\u00A0AM").performClick()
        compose.onNodeWithText("games lock at 8:30\u00A0PM and open again at 6\u00A0AM", substring = true).assertIsDisplayed()
        compose.onNodeWithText("At 6\u00A0AM you get one alert", substring = true).assertIsDisplayed()
        compose.onNodeWithContentDescription("A day from noon to noon. Bedtime from 8:30\u00A0PM to 6\u00A0AM.").assertIsDisplayed()
        compose.onNodeWithText("Bedtime").performClick()
        compose.onNodeWithText("Starts").assertDoesNotExist()
        compose.onNodeWithText("games stay open all day", substring = true).assertIsDisplayed()
        back()
        compose.onNodeWithText("Bedtime is off").assertIsDisplayed()
    }

    @Test
    fun aFailedBedtimeSaveSaysWhy() {
        show()
        tap("Alerts and bedtime")
        family.fake.failWith = Reason.Offline
        compose.onNodeWithText("Bedtime").performClick().assertIsOn()
        compose.onNodeWithText("Bedtime is back to what it was. Couldn't reach the server.", substring = true).assertIsDisplayed()
    }

    @Test
    fun theAlertsSwitchIsLeftOutUntilTheAppCanSendAlerts() {
        alerts = null
        show()
        tap("Alerts and bedtime")
        compose.onNodeWithText("Approval requests").assertDoesNotExist()
        assertEquals(null, requestAlertsOn(compose.activity))
    }

    @Test
    fun everythingPressableIsBigEnoughAndNamed() {
        family.existing = listOf(Passkey("old", "Old phone", family.fake.now))
        show()
        checkTargets()
        tap("Alerts and bedtime")
        checkTargets()
        back()
        tapNamed("Change parent PIN")
        checkTargets()
        back()
        tap("Pair a device")
        checkTargets()
    }

    private fun checkTargets() {
        compose.waitForIdle()
        val all = compose.onAllNodes(hasClickAction())
        val nodes = all.fetchSemanticsNodes()
        assertTrue(nodes.isNotEmpty())
        val min = with(compose.density) { 48.dp.toPx() } - 1
        nodes.forEach { node ->
            val name = node.config.toString()
            assertTrue(name, node.touchBoundsInRoot.height >= min && node.touchBoundsInRoot.width >= min || node.boundsInRoot.height < min)
            assertTrue(name, SemanticsProperties.Text in node.config || SemanticsProperties.ContentDescription in node.config || SemanticsActions.SetText in node.config)
        }
    }

    // Pictures for people to look at, in build/screenshots. They are not compared.

    @Test fun phonePictures() = allPictures("phone")

    @Test
    @Config(qualifiers = PHONE, fontScale = 1.5f)
    fun largeTextPictures() {
        family.devices.value += FamilyDevice(
            "uid_long", "dev_4", "The big tablet that lives in the kitchen next to the fruit bowl",
            isParent = false, isThisDevice = false, lastSeenAt = null,
        )
        allPictures("phone-large-text")
    }

    @Test
    @Config(qualifiers = TABLET)
    fun tabletPictures() = allPictures("tablet")

    @Test
    @Config(qualifiers = "w914dp-h411dp-land-xhdpi")
    fun aTimeCanBeSavedOnAPhoneOnItsSide() {
        show()
        tap("Alerts and bedtime")
        tap("Starts")
        picture("bedtime-picker-phone-on-its-side")
        compose.onNodeWithText("AM").performClick()
        compose.onNodeWithText("Save").assertIsDisplayed().performClick()
        compose.onNodeWithText("9:00\u00A0AM").assertExists()
        assertEquals("setBedtime true 09:00 07:00", family.fake.calls.last())
    }

    private fun allPictures(size: String) {
        phone.here = "mine"
        family.existing = listOf(Passkey("mine", "OnePlus 13", family.fake.now), Passkey("old", "Old phone", family.fake.now))
        show()
        picture("security-$size")
        compose.onNodeWithText("Old phone").performScrollTo()
        picture("security-end-$size")
        tap("Alerts and bedtime")
        picture("bedtime-$size")
        tap("Starts")
        picture("bedtime-picker-$size")
        compose.onNodeWithText("Cancel").performClick()
        back()
        tapNamed("Change parent PIN")
        compose.onNodeWithText("New PIN").performTextInput("1111")
        tap("Save PIN")
        picture("pin-$size")
        back()
        tap("Pair a device")
        picture("pair-$size")
    }

    /** Saving stops the screen, so this comes last in a test. */
    private fun assertSavedWithout(secret: String) {
        val out = Bundle()
        compose.runOnUiThread {
            InstrumentationRegistry.getInstrumentation().callActivityOnSaveInstanceState(compose.activity, out)
        }
        val parcel = Parcel.obtain()
        out.writeToParcel(parcel, 0)
        val bytes = parcel.marshall()
        parcel.recycle()
        fun has(text: String) = listOf(Charsets.UTF_8, Charsets.UTF_16LE).any { Collections.indexOfSubList(bytes.asList(), text.toByteArray(it).asList()) >= 0 }
        assertTrue("saved state wasn't read", has(SAVED_MARK))
        assertFalse(has(secret))
    }

    private fun picture(name: String) {
        compose.waitForIdle()
        val file = File("build/screenshots/$name.png").apply { parentFile?.mkdirs() }
        val dialog = ShadowDialog.getLatestDialog()?.takeIf { it.isShowing }?.window?.decorView
        // captureToImage shows the page behind a dialog instead of the dialog.
        val bitmap = if (dialog == null) {
            compose.onRoot().captureToImage().asAndroidBitmap()
        } else {
            Bitmap.createBitmap(dialog.width, dialog.height, Bitmap.Config.ARGB_8888).also { picture ->
                compose.runOnUiThread { dialog.draw(Canvas(picture)) }
            }
        }
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        compose.assertFits(name)
    }

    @Test
    @Config(qualifiers = PHONE, fontScale = 2f)
    fun largestTextPictures() = allPictures("phone-largest-text")

    @Test
    @Config(qualifiers = WIDE_PHONE)
    fun widerPhonePictures() = allPictures("phone-wide")
}

private const val SAVED_MARK = "saved mark"
private const val PHONE = "w360dp-h792dp-port-xhdpi"
private const val TABLET = "w1280dp-h800dp-land-xhdpi"

private const val WIDE_PHONE = "w411dp-h914dp-xhdpi"
