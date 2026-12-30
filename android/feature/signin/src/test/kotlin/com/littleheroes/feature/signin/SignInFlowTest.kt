package com.littleheroes.feature.signin

import com.littleheroes.core.testing.assertFits
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.Account
import com.littleheroes.core.data.Reason
import com.littleheroes.core.design.LittleHeroesTheme
import com.littleheroes.core.testing.FakeHeroServices
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36, 37], qualifiers = PHONE)
class SignInFlowTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val family = FakeHeroServices()
    private val sheet = FakeSheet()
    private var wentBack = false

    @Before
    fun startSignedOut() {
        runBlocking { family.account.signOut() }
        family.calls.clear()
    }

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
    fun aParentSignsInAndJoins() {
        show()
        signIn()
        compose.onNodeWithText("Join your household").assertIsDisplayed()
        compose.onNodeWithText("Signed in as parent@example.com").assertIsDisplayed()

        compose.onNodeWithText("Household code").performTextInput("test fam")
        compose.onNodeWithText("Join").performClick()
        compose.waitForIdle()
        assertEquals(listOf("signInWithEmail parent@example.com", "joinHousehold TESTFAM"), family.calls)
        assertTrue(family.account.account.value is Account.Ready)
    }

    @Test
    fun eachSignInFailureSaysWhatToDo() {
        show()
        fillIn()
        mapOf(
            Reason.WrongSecret to "Wrong email or password. Try again, or choose Forgot password.",
            Reason.Offline to "No connection. Check your internet, then try again.",
            Reason.TooManyTries to "Too many tries. Wait a few minutes, then try again.",
            Reason.NotAllowed to "This account can't sign in. Try another account.",
            Reason.Refused to "The server said no",
            Reason.Unknown to "Something went wrong. Try again.",
        ).forEach { (reason, words) ->
            family.failWith = reason
            signInButton().performClick()
            compose.onNodeWithText(words).assertIsDisplayed()
        }
        // What was typed is still there, so a second try is one press.
        family.failWith = null
        signInButton().performClick()
        compose.onNodeWithText("Join your household").assertIsDisplayed()
    }

    @Test
    fun emptyFieldsAreNotSent() {
        show()
        signInButton().performClick()
        compose.onNodeWithText("Enter your email and password.").assertIsDisplayed()
        assertEquals(emptyList<String>(), family.calls)
    }

    @Test
    fun theKeyboardsDoneKeySignsIn() {
        show()
        compose.onNodeWithText("Email").performTextInput("parent@example.com")
        compose.onNodeWithText("Password").apply { performTextInput("made-up-secret") }.performImeAction()
        compose.onNodeWithText("Join your household").assertIsDisplayed()
    }

    @Test
    fun passwordManagersKnowTheFields() {
        show()
        compose.onNodeWithText("Password").assert(
            SemanticsMatcher.expectValue(SemanticsProperties.ContentType, ContentType.Password),
        )
        compose.onNodeWithText("Password").assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.Password))
        compose.onNodeWithText("Email").assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.ContentType))
    }

    @Test
    fun aHiddenPasswordIsDotsToAccessibilityServices() {
        show()
        compose.onNodeWithText("Password").performTextInput("made-up-secret")
        handedToServices().let {
            assertFalse("made-up-secret" in it)
            assertTrue("\u2022".repeat(14) in it)
        }
        // What a password manager saves is still the password.
        val filled = compose.onNodeWithText("Password").fetchSemanticsNode().config[SemanticsProperties.FillableData]
        assertEquals("made-up-secret", filled.textValue.toString())

        compose.onNodeWithText("Show password").performClick()
        assertTrue("made-up-secret" in handedToServices())
        compose.onNodeWithText("Hide password").performClick()
        assertFalse("made-up-secret" in handedToServices())
    }

    @Test
    fun codesAreOnlyForScreenReaders() {
        show()
        signIn()
        compose.onNodeWithText("Household code").performTextInput("TESTFAM")
        compose.onNodeWithText("I have a pairing code").performScrollTo().performClick()
        compose.onNodeWithText("Pairing code").performTextInput("made-up-pairing")
        handedToServices().let {
            assertTrue("Join" in it)
            assertFalse("TESTFAM" in it)
            assertFalse("made-up-pairing" in it)
        }
    }

    @Test
    fun aForgottenPasswordGetsALink() {
        show()
        compose.onNodeWithText("Email").performTextInput("parent@example.com")
        compose.onNodeWithText("Forgot password?").performClick()
        compose.onNodeWithText("Send the link").performClick()
        compose.onNodeWithText("If this email has an account", substring = true).assertIsDisplayed()
        assertEquals(listOf("sendPasswordReset parent@example.com"), family.calls)
        back()
        compose.onNodeWithText("Password").assertIsDisplayed()
        assertFalse(wentBack)
    }

    @Test
    fun resetDoesNotTellWhichEmailsHaveAnAccount() {
        show()
        compose.onNodeWithText("Email").performTextInput("stranger@example.com")
        compose.onNodeWithText("Forgot password?").performClick()
        family.failWith = Reason.NoLongerThere
        compose.onNodeWithText("Send the link").performClick()
        compose.onNodeWithText("If this email has an account", substring = true).assertIsDisplayed()
    }

    @Test
    fun googleIsHiddenUntilItIsSetUp() {
        show(googleClientId = "")
        compose.onAllNodesWithText("Sign in with Google").assertCountEquals(0)
    }

    @Test
    fun googleSignsInAndAClosedSheetIsNoProblem() {
        sheet.answer = null
        show(googleClientId = "test-client")
        compose.onNodeWithText("Sign in with Google").performClick()
        compose.waitForIdle()
        assertEquals(emptyList<String>(), family.calls)

        sheet.fails = Reason.NoLongerThere
        compose.onNodeWithText("Sign in with Google").performClick()
        compose.onNodeWithText("No Google account found on this device. Use your email instead.").assertIsDisplayed()

        sheet.fails = null
        sheet.answer = "token"
        compose.onNodeWithText("Sign in with Google").performClick()
        compose.onNodeWithText("Join your household").assertIsDisplayed()
    }

    @Test
    fun aRefusedCodeAsksForThePairingCodeToo() {
        show()
        signIn()
        compose.onNodeWithText("Join").performClick()
        compose.onNodeWithText("That isn't a household code.", substring = true).assertIsDisplayed()

        compose.onNodeWithText("Household code").performTextInput("TESTFAM")
        family.failWith = Reason.NotAllowed
        compose.onNodeWithText("Join").performClick()
        compose.onNodeWithText("That didn't work.", substring = true).assertIsDisplayed()

        family.failWith = null
        compose.onNodeWithText("Pairing code").performTextInput("made-up-pairing")
        compose.onNodeWithText("Join").performClick()
        compose.waitForIdle()
        assertTrue(family.account.account.value is Account.Ready)
    }

    @Test
    fun backLeavesSignInOrTheAccount() {
        show()
        back()
        assertTrue(wentBack)
        signIn()
        compose.onNodeWithText("Use another account").performScrollTo().performClick()
        compose.onNodeWithText("Password").assertIsDisplayed()
        compose.onAllNodesWithText("parent@example.com").assertCountEquals(0)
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

    private fun takePictures(name: String) {
        show(googleClientId = "test-client")
        fillIn()
        family.failWith = Reason.WrongSecret
        signInButton().performClick()
        compose.waitForIdle()
        compose.onNode(isRoot()).savePicture("signin-$name")
        compose.assertFits("signin-$name")
        compose.onNodeWithText("Forgot password?").performScrollTo().assertIsDisplayed()
        family.failWith = null
        signInButton().performScrollTo().assertHeightIsAtLeast(48.dp).performClick()
        compose.onNodeWithText("I have a pairing code").performScrollTo().performClick()
        compose.onNode(isRoot()).savePicture("join-$name")
        compose.assertFits("join-$name")
        compose.onNodeWithText("Use another account").performScrollTo().assertIsDisplayed()
    }

    private fun show(googleClientId: String = "") = compose.setContent {
        LittleHeroesTheme {
            Surface(Modifier.fillMaxSize()) {
                SignInFlow(family, onBack = { wentBack = true }, googleClientId = googleClientId, sheet = sheet)
            }
        }
    }

    private fun fillIn() {
        compose.onNodeWithText("Email").performTextInput("parent@example.com")
        compose.onNodeWithText("Password").performTextInput("made-up-secret")
    }

    private fun signIn() {
        fillIn()
        signInButton().performClick()
        compose.waitForIdle()
    }

    private fun signInButton() = compose.onNode(hasText("Sign in") and hasClickAction())

    private fun back() {
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
    }

    @Test
    @Config(qualifiers = PHONE, fontScale = 2f)
    fun phoneWithLargestText() = takePictures("phone-largest-text")

    @Test
    @Config(qualifiers = WIDE_PHONE)
    fun widerPhone() = takePictures("phone-wide")
}

private const val WIDE_PHONE = "w411dp-h914dp-xhdpi"
