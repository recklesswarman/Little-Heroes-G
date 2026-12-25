package com.littleheroes.core.data

import com.google.firebase.auth.FirebaseAuthInvalidCredentialsException
import com.google.firebase.auth.FirebaseAuthInvalidUserException
import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.firebase.functions.FirebaseFunctionsException.Code
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class HouseholdAccountTest {
    private val email = "Parent.One@example.com"
    private val ready = Account.Ready("TESTFAM", "uid_parent", email, isParent = true)

    private fun newDevice() = FakeDevice().apply { membership = null }
    private fun Setup.account() = services.account.account.value
    private fun offline() = refusal(Code.UNAVAILABLE, "UNAVAILABLE")

    private fun TestScope.linked(vararg links: Pair<String, String>, server: FakeServer = FakeServer()): Setup {
        val documents = FakeDocuments()
        links.forEach { (id, code) -> documents.put("user_households/$id", "householdCode" to code) }
        return Setup(this, documents, server, newDevice())
    }

    @Test
    fun `signed out`() = runTest {
        assertEquals(Account.SignedOut, Setup(this, signIn = FakeSignIn(null)).account())
    }

    @Test
    fun `finds the household by account before email, and joins it`() = runTest {
        val setup = linked("uid_parent" to " testfam ", "email_parent_one_example_com" to "OTHERFAM")
        assertEquals(ready, setup.account())
        assertEquals(
            Call("joinHousehold", "TESTFAM", mapOf("deviceLabel" to "Test phone", "deviceId" to "dev_this")),
            setup.server.calls.single(),
        )
        assertEquals(Membership("uid_parent", "TESTFAM", true), setup.device.membership)
    }

    @Test
    fun `finds the household by email, and links the account`() = runTest {
        val setup = linked("email_parent_one_example_com" to "TESTFAM")
        assertEquals(ready, setup.account())
        assertEquals(
            mapOf("userId" to "uid_parent", "householdCode" to "TESTFAM", "email" to email, "updatedAt" to START.toString()),
            setup.documents.saved.value["user_households/uid_parent"],
        )
    }

    @Test
    fun `no household yet, also when the rules hide the missing link`() = runTest {
        assertEquals(Account.NoHousehold(email), linked().account())
        assertEquals(Account.NoHousehold(email), linked("uid_parent" to "HERO-8842").account())
        val hidden = FakeDocuments().apply {
            getError = { FirebaseFirestoreException("no", FirebaseFirestoreException.Code.PERMISSION_DENIED) }
        }
        assertEquals(Account.NoHousehold(email), Setup(this, hidden, device = newDevice()).account())
    }

    @Test
    fun `opens without a connection and joins when it is back`() = runTest {
        val server = FakeServer().apply {
            role = "device"
            joinError = { offline() }
        }
        val setup = Setup(this, server = server)
        assertEquals(ready, setup.account())
        server.joinError = { null }
        advanceTimeBy(2_001)
        assertEquals(ready.copy(isParent = false), setup.account())
    }

    @Test
    fun `a new device without a connection keeps trying`() = runTest {
        val server = FakeServer().apply { joinError = { offline() } }
        val setup = linked("uid_parent" to "TESTFAM", server = server)
        assertEquals(Account.CantLoad(Reason.Offline), setup.account())
        server.joinError = { null }
        advanceTimeBy(2_001)
        assertEquals(ready, setup.account())
    }

    @Test
    fun `logged out from another device while the app is open`() = runTest {
        val setup = Setup(this)
        assertEquals(ready, setup.account())
        setup.server.joinError = { refusal(Code.PERMISSION_DENIED, "Device has been revoked") }
        setup.documents.refusals.emit(Unit)
        runCurrent()
        assertEquals(Account.NoHousehold(email), setup.account())
    }

    @Test
    fun `a removed device forgets the household`() = runTest {
        val server = FakeServer().apply { joinError = { refusal(Code.PERMISSION_DENIED, "Device has been revoked") } }
        val setup = Setup(this, server = server)
        assertEquals(Account.NoHousehold(email), setup.account())
        assertNull(setup.device.membership)
    }

    @Test
    fun `someone else's saved household isn't used`() = runTest {
        val device = FakeDevice().apply { membership = Membership("uid_other", "OTHERFAM", true) }
        assertEquals(Account.NoHousehold(email), Setup(this, device = device).account())
    }

    @Test
    fun `joining by hand`() = runTest {
        val setup = linked()
        setup.services.account.joinHousehold(" testfam ", " aB3_ xY-9 Qr5t\u00a0Zz0w KLmn 7p\n")
        assertEquals(ready, setup.account())
        assertEquals("aB3_xY-9Qr5tZz0wKLmn7p", setup.server.last("joinHousehold").args["inviteToken"])
        assertEquals("TESTFAM", setup.documents.saved.value["user_households/uid_parent"]!!["householdCode"])
    }

    @Test
    fun `a wrong code leaves everything as it was`() = runTest {
        val setup = linked()
        assertEquals(Reason.WrongSecret, reasonOf { setup.services.account.joinHousehold("a b") })
        setup.server.joinError = { refusal(Code.NOT_FOUND, "Household not found") }
        assertEquals(Reason.WrongSecret, reasonOf { setup.services.account.joinHousehold("NOSUCH") })
        setup.server.joinError = { refusal(Code.PERMISSION_DENIED, "Could not join household. Check the household code") }
        assertEquals(Reason.WrongSecret, reasonOf { setup.services.account.joinHousehold("TESTFAM") })
        assertEquals(Account.NoHousehold(email), setup.account())
    }

    @Test
    fun `signing in and out`() = runTest {
        val setup = Setup(this, device = newDevice(), signIn = FakeSignIn(null))
        setup.documents.put("user_households/uid_parent", "householdCode" to "TESTFAM")
        setup.signIn.error = FirebaseAuthInvalidCredentialsException("ERROR_WRONG_PASSWORD", "x")
        assertEquals(Reason.WrongSecret, reasonOf { setup.services.account.signInWithEmail(email, "nope") })
        assertEquals(Reason.WrongSecret, reasonOf { setup.services.account.signInWithEmail(" ", "") })
        setup.signIn.error = null
        setup.services.account.signInWithEmail(" $email ", "right")
        runCurrent()
        assertEquals(ready, setup.account())
        setup.services.account.signOut()
        runCurrent()
        assertEquals(Account.SignedOut, setup.account())
        assertNull(setup.device.membership)
    }

    @Test
    fun `password reset doesn't say who has an account`() = runTest {
        val setup = Setup(this)
        setup.signIn.error = FirebaseAuthInvalidUserException("ERROR_USER_NOT_FOUND", "x")
        assertNull(reasonOf { setup.services.account.sendPasswordReset("who@example.com") })
        setup.signIn.error = FirebaseAuthInvalidCredentialsException("ERROR_INVALID_EMAIL", "x")
        assertEquals(Reason.WrongSecret, reasonOf { setup.services.account.sendPasswordReset("who") })
    }
}
