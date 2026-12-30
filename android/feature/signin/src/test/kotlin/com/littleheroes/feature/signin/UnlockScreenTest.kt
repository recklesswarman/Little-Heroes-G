package com.littleheroes.feature.signin

import com.littleheroes.core.testing.assertFits
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.ComponentDialog
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.ParentTask
import com.littleheroes.core.data.WaitingTask
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.ParentUnlock
import com.littleheroes.core.data.Reason
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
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
class UnlockScreenTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val family = FakeHeroServices()
    private val sheet = FakeSheet()

    @Test
    fun itOpensOnlyWhenAnActionWaits() {
        show()
        compose.onAllNodesWithText("Enter your parent PIN").assertCountEquals(0)
        ask()
        compose.onNodeWithText("Enter your parent PIN").assertIsDisplayed()
        compose.onNodeWithText("Unlock").assertIsNotEnabled()
    }

    @Test
    fun theRightPinUnlocks() {
        show()
        ask()
        type("1234")
        compose.onNodeWithText("Unlock").assertIsEnabled().performClick()
        compose.onAllNodesWithText("Enter your parent PIN").assertCountEquals(0)
        assertNotNull(family.unlock.unlockedUntil.value)
    }

    @Test
    fun aWrongPinCanBeTypedAgain() {
        show()
        ask()
        type("9999")
        compose.onNodeWithText("Unlock").performClick()
        compose.onNodeWithText("Wrong PIN. Try again.").assertIsDisplayed()
        compose.onNodeWithContentDescription("0 digits entered").assertExists()
        assertNull(family.unlock.unlockedUntil.value)
        type("1234")
        compose.onNodeWithText("Unlock").performClick()
        assertNotNull(family.unlock.unlockedUntil.value)
    }

    @Test
    fun lockoutAndOfflineSayWhatToDo() {
        show()
        ask()
        family.failWith = Reason.TooManyTries
        type("1234")
        compose.onNodeWithText("Unlock").performClick()
        compose.onNodeWithText("Too many wrong tries. Wait a few minutes, then try again.").assertIsDisplayed()
        family.failWith = Reason.Offline
        type("1234")
        compose.onNodeWithText("Unlock").performClick()
        compose.onNodeWithText("Your PIN is checked online.", substring = true).assertIsDisplayed()
        // The PIN stays, so trying again is one press.
        family.failWith = null
        compose.onNodeWithText("Unlock").performClick()
        assertNotNull(family.unlock.unlockedUntil.value)
    }

    @Test
    fun aPinHasAtMostEightDigitsAndTheLastCanBeDeleted() {
        show()
        ask()
        type("123456789")
        compose.onNodeWithContentDescription("8 digits entered").assertExists()
        compose.onNodeWithContentDescription("Delete last digit").performClick()
        compose.onNodeWithContentDescription("7 digits entered").assertExists()
    }

    @Test
    fun closingCancelsAndForgetsThePin() {
        show()
        ask()
        type("12")
        compose.onNodeWithText("Close").performClick()
        compose.onAllNodesWithText("Enter your parent PIN").assertCountEquals(0)
        assertEquals(listOf("cancelUnlock"), family.calls)
        ask()
        compose.onNodeWithContentDescription("0 digits entered").assertExists()
    }

    @Test
    fun theBackButtonCancels() {
        show()
        ask()
        compose.runOnUiThread { (ShadowDialog.getLatestDialog() as ComponentDialog).onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
        assertEquals(listOf("cancelUnlock"), family.calls)
    }

    @Test
    fun aFingerprintUnlocks() {
        show()
        ask()
        compose.onNodeWithText("Use fingerprint").performClick()
        compose.waitForIdle()
        assertEquals(listOf("passkeyRequestJson", "unlockWithPasskey"), family.calls)
        compose.onAllNodesWithText("Enter your parent PIN").assertCountEquals(0)
    }

    @Test
    fun fingerprintProblemsLeadBackToThePin() {
        show()
        ask()
        sheet.answer = null
        compose.onNodeWithText("Use fingerprint").performClick()
        compose.onNodeWithText("Enter your parent PIN").assertIsDisplayed()
        sheet.fails = Reason.NoLongerThere
        compose.onNodeWithText("Use fingerprint").performClick()
        compose.onNodeWithText("No fingerprint is set up here yet.", substring = true).assertIsDisplayed()
        sheet.fails = Reason.Unknown
        compose.onNodeWithText("Use fingerprint").performClick()
        compose.onNodeWithText("The fingerprint didn't work.", substring = true).assertIsDisplayed()
        assertNull(family.unlock.unlockedUntil.value)
    }

    @Test
    fun aHouseholdWithoutAPinChoosesOne() {
        val withoutPin = object : ParentUnlock by family.unlock {
            override suspend fun isPinSet() = false
            override suspend fun unlockWithPin(pin: String) = family.unlock.unlockWithPin(if (pin == "2580") "1234" else pin)
        }
        show(object : HeroServices by family {
            override val unlock = withoutPin
        })
        ask()
        compose.onNodeWithText("Choose a parent PIN").assertIsDisplayed()
        type("1234")
        compose.onNodeWithText("Next").performClick()
        compose.onNodeWithText("Too easy to guess.", substring = true).assertIsDisplayed()
        type("2580")
        compose.onNodeWithText("Next").performClick()
        type("4821")
        compose.onNodeWithText("Save PIN").performClick()
        compose.onNodeWithText("The two PINs don't match. Choose a PIN again.").assertIsDisplayed()
        type("2580")
        compose.onNodeWithText("Next").performClick()
        type("2580")
        compose.onNodeWithText("Save PIN").performClick()
        compose.waitForIdle()
        assertEquals(listOf("setPin", "unlockWithPin"), family.calls)
        assertNotNull(family.unlock.unlockedUntil.value)
    }

    @Test
    fun itSaysWhatThePinLetsThrough() {
        show()
        ask()
        val tasks = family.unlock.waitingTasks as MutableStateFlow
        tasks.value = listOf(WaitingTask(ParentTask.Approve, "Tidy the playroom", more = 1), WaitingTask(ParentTask.SetBedtime))
        compose.onNodeWithText("This approves “Tidy the playroom”.").assertIsDisplayed()
        compose.onNodeWithText("2 more changes are waiting too.").assertIsDisplayed()
        tasks.value = listOf(WaitingTask(ParentTask.ChangeReward))
        compose.onNodeWithText("A change is waiting for your PIN.").assertIsDisplayed()
    }

    @Test
    fun aWaitAfterWrongPinsIsCountedInMinutes() {
        val waiting = object : ParentUnlock by family.unlock {
            override suspend fun unlockWithPin(pin: String) = throw HeroException(Reason.TooManyTries, waitMinutes = 5)
        }
        show(object : HeroServices by family {
            override val unlock = waiting
        })
        ask()
        type("9753")
        compose.onNodeWithText("Unlock").performClick()
        compose.onNodeWithText("Too many wrong tries. Wait 5 minutes, then try again.").assertIsDisplayed()
    }

    @Test
    fun aKeyboardCanTypeThePin() {
        show()
        ask()
        compose.onNode(isFocused()).performKeyInput {
            listOf(Key.One, Key.Two, Key.Three, Key.Four, Key.Enter).forEach { pressKey(it) }
        }
        compose.waitForIdle()
        assertNotNull(family.unlock.unlockedUntil.value)
    }

    @Test
    fun screenshotsAreBlocked() {
        show()
        ask()
        val flags = ShadowDialog.getLatestDialog().window!!.attributes.flags
        assertNotEquals(0, flags and WindowManager.LayoutParams.FLAG_SECURE)
    }

    @Test
    fun phonePicture() = takePicture("phone")

    @Test
    @Config(qualifiers = TABLET)
    fun tabletPicture() = takePicture("tablet")

    @Test
    @Config(qualifiers = PHONE_ON_ITS_SIDE)
    fun sidewaysPicture() = takePicture("phone-sideways")

    @Test
    @Config(qualifiers = SMALL_PHONE, fontScale = 1.5f)
    fun smallPhoneLargeTextPicture() = takePicture("small-phone-large-text")

    private fun takePicture(name: String) {
        show()
        ask()
        type("9999")
        compose.onNodeWithText("Unlock").performScrollTo().performClick()
        type("12")
        compose.onNodeWithText("5").assertHeightIsAtLeast(48.dp).assertWidthIsAtLeast(48.dp)
        compose.onNode(isDialog()).savePicture("unlock-$name")
        compose.assertFits("unlock-$name")
        compose.onNodeWithText("Use fingerprint").performScrollTo().assertIsDisplayed()
    }

    private fun show(services: HeroServices = family) = compose.setContent {
        LittleHeroesTheme {
            Surface(Modifier.fillMaxSize()) { Text("Behind") }
            UnlockScreen(services, sheet)
        }
    }

    private fun ask() {
        (family.unlock.unlockWanted as MutableStateFlow).value = true
        compose.waitForIdle()
    }

    private fun type(pin: String) = pin.forEach { compose.onNodeWithText(it.toString()).performScrollTo().performClick() }

    @Test
    @Config(qualifiers = PHONE, fontScale = 2f)
    fun phoneWithLargestText() = takePicture("phone-largest-text")

    @Test
    @Config(qualifiers = WIDE_PHONE)
    fun widerPhone() = takePicture("phone-wide")
}

private const val WIDE_PHONE = "w411dp-h914dp-xhdpi"
