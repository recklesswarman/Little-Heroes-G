package com.littleheroes.app

import com.littleheroes.core.testing.assertFits
import android.os.Bundle
import android.os.Looper
import android.os.Parcel
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.test.platform.app.InstrumentationRegistry
import androidx.lifecycle.Lifecycle
import com.littleheroes.core.data.Account
import com.littleheroes.core.data.Reason
import com.littleheroes.core.testing.assertReachable
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.Duration

/** The whole parent side on a device where "A parent" was picked before. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = PHONE, application = ParentDeviceApplication::class)
class ParentAppTest {
    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    private val family get() = compose.activity.family

    @Test
    fun aParentStartsInTheInbox() {
        tab("Inbox").assertIsSelected()
    }

    @Test
    fun backGoesToInboxFirstAndThenLeaves() {
        tab("Security").performClick()
        tab("Security").assertIsSelected()
        tab("More").performClick()
        back()
        tab("Inbox").assertIsSelected()
        assertFalse(compose.activity.isFinishing)
        compose.runOnUiThread {
            assertFalse(compose.activity.onBackPressedDispatcher.hasEnabledCallbacks())
        }
    }

    @Test
    fun theTabSurvivesARotation() {
        tab("More").performClick()
        compose.activityRule.scenario.recreate()
        tab("More").assertIsSelected()
    }

    @Test
    fun signInJoinAndSignOut() {
        account(Account.SignedOut)
        compose.onNodeWithText("Email").performTextInput("parent@example.com")
        compose.onNodeWithText("Password").performTextInput(SECRET)
        compose.activityRule.scenario.recreate()
        compose.onNodeWithText("parent@example.com").assertIsDisplayed()
        signInButton().performClick()
        compose.onNodeWithText("Household code").performTextInput(CODE)
        compose.onNodeWithText("Join").performClick()
        tab("Inbox").assertIsSelected()

        tab("More").performClick()
        compose.onNodeWithText("Sign out").performScrollTo().performClick()
        compose.onNodeWithText("Stay signed in").performClick()
        tab("More").assertIsSelected()
        compose.onNodeWithText("Sign out").performScrollTo().performClick()
        compose.onNode(hasText("Sign out") and hasAnyAncestor(isDialog())).performClick()
        compose.waitForIdle()
        assertEquals(listOf("lock", "signOut"), family.calls.takeLast(2))
        // Nothing typed before is left for the next person.
        compose.onNodeWithText("Email").assertIsDisplayed()
        compose.onAllNodesWithText("parent@example.com").assertCountEquals(0)
        assertNull(family.unlock.unlockedUntil.value)
    }

    @Test
    fun aFailedSignOutSaysSo() {
        tab("More").performClick()
        family.failWith = Reason.Offline
        compose.onNodeWithText("Sign out").performScrollTo().performClick()
        compose.onNode(hasText("Sign out") and hasAnyAncestor(isDialog())).performClick()
        compose.onNodeWithText("You're still signed in. Check your internet, then try again.").performScrollTo().assertIsDisplayed()
    }

    @Test
    fun anAccountThatIsNoParentGetsAClearPage() {
        account(Account.Ready("TESTFAM", "uid_kid", "someone@example.com", isParent = false))
        compose.onNodeWithText("This isn't a parent account").assertIsDisplayed()
        compose.onAllNodesWithText("Security").assertCountEquals(0)
        compose.onRoot().savePicture("not-a-parent")
        compose.assertReachable("not-a-parent")
        compose.onNodeWithText("Sign out").performClick()
        compose.onNodeWithText("Sign out on this device?").assertIsDisplayed()
    }

    @Test
    fun unlockCoversTheAppAndStaysThroughARotation() {
        wantUnlock()
        type("12")
        compose.activityRule.scenario.recreate()
        compose.onNodeWithText("Enter your parent PIN").assertIsDisplayed()
        compose.onNodeWithContentDescription("2 digits entered").assertExists()
        type("34")
        compose.onNodeWithText("Unlock").performClick()
        compose.waitForIdle()
        assertNotNull(family.unlock.unlockedUntil.value)
        tab("Inbox").assertIsDisplayed()
    }

    @Test
    fun aWaitingActionIsDroppedAfterAMinuteAway() {
        fun leaveFor(seconds: Long) {
            compose.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(seconds))
            compose.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
            compose.waitForIdle()
        }
        wantUnlock()
        // A password manager's own screen, for example.
        leaveFor(20)
        compose.onNodeWithText("Enter your parent PIN").assertIsDisplayed()
        leaveFor(61)
        compose.onNodeWithText("Enter your parent PIN").assertDoesNotExist()
        assertTrue("cancelUnlock" in family.calls)
    }

    @Test
    fun aHouseholdThatCantBeReachedSaysSo() {
        account(Account.CantLoad(Reason.Offline))
        compose.onNodeWithText("Can't reach your household yet").assertIsDisplayed()
        compose.onNodeWithText("Sign out").assertIsDisplayed()
    }

    @Test
    fun tenIdleMinutesLock() {
        unlock()
        idle(9)
        compose.runOnUiThread { compose.activity.onUserInteraction() }
        idle(9)
        assertNotNull(family.unlock.unlockedUntil.value)
        idle(1)
        assertNull(family.unlock.unlockedUntil.value)
    }

    @Test
    fun closingTheAppLocks() {
        unlock()
        val family = family
        compose.activityRule.scenario.close()
        assertNull(family.unlock.unlockedUntil.value)
    }

    @Test
    fun nothingSecretIsInSavedState() {
        tab("Security").performClick()
        wantUnlock()
        type(PIN)
        savedState().let { state ->
            assertTrue("The check can find what is saved", "Security" in state)
            assertFalse(PIN in state)
        }
        compose.onNodeWithText("Close").performClick()

        account(Account.SignedOut)
        compose.onNodeWithText("Email").performTextInput("parent@example.com")
        compose.onNodeWithText("Password").performTextInput(SECRET)
        assertFalse(SECRET in savedState())
        signInButton().performClick()
        compose.onNodeWithText("Household code").performTextInput(CODE)
        compose.onNodeWithText("I have a pairing code").performClick()
        compose.onNodeWithText("Pairing code").performTextInput(PAIRING)
        savedState().let { state ->
            listOf(SECRET, CODE, PAIRING).forEach { assertFalse(it in state) }
        }
    }

    @Test
    fun phonePictures() = takePictures("phone")

    @Test
    @Config(qualifiers = TABLET)
    fun tabletPictures() = takePictures("tablet")

    @Test
    @Config(qualifiers = PHONE_ON_ITS_SIDE)
    fun sidewaysPictures() = takePictures("phone-sideways")

    @Test
    @Config(qualifiers = SMALL_PHONE, fontScale = 1.5f)
    fun smallPhoneLargeTextPictures() = takePictures("small-phone-large-text")

    @Test
    @Config(qualifiers = PHONE, fontScale = 2f)
    fun largestTextPictures() = takePictures("phone-largest-text")

    @Test
    @Config(qualifiers = WIDE_PHONE)
    fun widerPhonePictures() = takePictures("phone-wide")

    private fun takePictures(name: String) {
        ParentTab.entries.forEach { tab(compose.activity.getString(it.label)).assertIsDisplayed() }
        tab("More").performClick()
        compose.waitForIdle()
        compose.onRoot().savePicture("more-$name")
        compose.assertReachable("more-$name")
        compose.assertFits("more-$name")
        compose.onNodeWithText("Sign out").performScrollTo().assertIsDisplayed()
        compose.onRoot().savePicture("more-end-$name")
        compose.assertReachable("more-end-$name")
        compose.assertFits("more-end-$name")
    }

    private fun tab(label: String) = compose.onNode(hasText(label) and isSelectable())

    private fun signInButton() = compose.onNode(hasText("Sign in") and hasClickAction())

    private fun back() {
        compose.waitForIdle()
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
    }

    private fun account(value: Account) {
        (family.account.account as MutableStateFlow).value = value
        compose.waitForIdle()
    }

    private fun wantUnlock() {
        (family.unlock.unlockWanted as MutableStateFlow).value = true
        compose.waitForIdle()
    }

    private fun unlock() {
        wantUnlock()
        type("1234")
        compose.onNodeWithText("Unlock").performClick()
        compose.waitForIdle()
        assertNotNull(family.unlock.unlockedUntil.value)
    }

    private fun type(pin: String) = pin.forEach { compose.onNodeWithText(it.toString()).performClick() }

    private fun idle(minutes: Long) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMinutes(minutes))

    /** Everything Android would write to disk for this screen, as searchable text. */
    private fun savedState(): String {
        compose.waitForIdle()
        val state = Bundle()
        compose.runOnUiThread {
            InstrumentationRegistry.getInstrumentation()
                .callActivityOnSaveInstanceState(compose.activity, state)
        }
        val parcel = Parcel.obtain()
        try {
            state.writeToParcel(parcel, 0)
            val bytes = parcel.marshall()
            // Strings are stored as UTF-16, saved classes as UTF-8. Either may start on an odd byte.
            return String(bytes, Charsets.UTF_8) + String(bytes, Charsets.UTF_16LE) +
                String(bytes.copyOfRange(1, bytes.size), Charsets.UTF_16LE)
        } finally {
            parcel.recycle()
            // Saving pauses the screen. This opens it again.
            compose.activityRule.scenario.recreate()
        }
    }

    private companion object {
        const val PIN = "7391"
        const val SECRET = "made-up-secret"
        const val CODE = "TESTFAM"
        const val PAIRING = "made-up-pairing"
    }
}
