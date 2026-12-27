package com.littleheroes.core.data

import com.google.firebase.FirebaseNetworkException
import com.google.firebase.FirebaseTooManyRequestsException
import com.google.firebase.auth.FirebaseAuthInvalidCredentialsException
import com.google.firebase.auth.FirebaseAuthInvalidUserException
import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.firebase.functions.FirebaseFunctionsException.Code
import kotlinx.coroutines.CancellationException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.IOException

/** The messages are the server's own, from functions-ledger/src and shared/ledger/core.js. */
@RunWith(RobolectricTestRunner::class)
class ErrorsTest {
    private fun reason(code: Code, message: String, cause: Throwable? = null) =
        refusal(code, message, cause).toHeroException().reason

    @Test
    fun `permission-denied means different things`() {
        assertEquals(Reason.WrongSecret, reason(Code.PERMISSION_DENIED, "Incorrect PIN"))
        assertEquals(Reason.WrongSecret, reason(Code.PERMISSION_DENIED, "Unknown passkey credential"))
        assertEquals(
            Reason.WrongSecret,
            reason(Code.PERMISSION_DENIED, "Could not join household. Check the household code and parent invite token and try again."),
        )
        assertEquals(Reason.NotAllowed, reason(Code.PERMISSION_DENIED, "Caller is not a household member"))
        assertEquals(Reason.NotAllowed, reason(Code.PERMISSION_DENIED, "Passkeys are not allowed in this app"))
        assertEquals(Reason.NotAllowed, reason(Code.PERMISSION_DENIED, "Device has been revoked"))
    }

    @Test
    fun `only a missing or ended session counts as session ended`() {
        fun ended(message: String) = refusal(Code.PERMISSION_DENIED, message).toHeroException().isSessionEnded
        assertTrue(ended("Parent session required"))
        assertTrue(ended("Parent session expired"))
        assertFalse(ended("Caller is not a household member"))
        assertFalse(ended("Only a parent can manage parents"))
        assertFalse(ended("Incorrect PIN"))
    }

    @Test
    fun `other server refusals`() {
        assertEquals(Reason.TooManyTries, reason(Code.RESOURCE_EXHAUSTED, "PIN entry is temporarily locked"))
        assertEquals(Reason.NoLongerThere, reason(Code.NOT_FOUND, "Request not found"))
        assertEquals(Reason.Refused, reason(Code.FAILED_PRECONDITION, "This household is not using the ledger."))
        assertEquals(Reason.Refused, reason(Code.INVALID_ARGUMENT, "costCoins must be an integer"))
        assertTrue(refusal(Code.FAILED_PRECONDITION, "The topic list is full (20)").toHeroException().isListFull)
        assertFalse(refusal(Code.FAILED_PRECONDITION, "This household is not using the ledger.").toHeroException().isListFull)
        assertEquals(Reason.NotAllowed, reason(Code.UNAUTHENTICATED, "Sign in required"))
        assertEquals(Reason.Unknown, reason(Code.INTERNAL, "INTERNAL"))
    }

    @Test
    fun `an answered request says how it was answered`() {
        val chore = refusal(Code.FAILED_PRECONDITION, "request is not pending (approved)").toHeroException()
        assertEquals(Reason.NoLongerThere, chore.reason)
        assertEquals("approved", chore.earlierAnswer)
        assertEquals("voided", refusal(Code.FAILED_PRECONDITION, "hold is not authorized (voided)").toHeroException().earlierAnswer)
        assertNull(refusal(Code.FAILED_PRECONDITION, "wallet is archived").toHeroException().earlierAnswer)
    }

    @Test
    fun `no connection is offline however it is reported`() {
        assertEquals(Reason.Offline, reason(Code.UNAVAILABLE, "UNAVAILABLE"))
        assertEquals(Reason.Offline, reason(Code.DEADLINE_EXCEEDED, "DEADLINE_EXCEEDED"))
        assertEquals(Reason.Offline, reason(Code.INTERNAL, "INTERNAL", IOException("reset")))
        assertEquals(Reason.Offline, IOException().toHeroException().reason)
        assertEquals(Reason.Offline, FirebaseNetworkException("offline").toHeroException().reason)
        assertEquals(
            Reason.Offline,
            FirebaseFirestoreException("offline", FirebaseFirestoreException.Code.UNAVAILABLE).toHeroException().reason,
        )
    }

    @Test
    fun `sign-in errors`() {
        assertEquals(Reason.WrongSecret, FirebaseAuthInvalidCredentialsException("ERROR_WRONG_PASSWORD", "x").toHeroException().reason)
        assertEquals(Reason.WrongSecret, FirebaseAuthInvalidUserException("ERROR_USER_NOT_FOUND", "x").toHeroException().reason)
        assertEquals(Reason.NotAllowed, FirebaseAuthInvalidUserException("ERROR_USER_DISABLED", "x").toHeroException().reason)
        assertEquals(Reason.TooManyTries, FirebaseTooManyRequestsException("x").toHeroException().reason)
        assertEquals(Reason.Unknown, IllegalStateException("x").toHeroException().reason)
    }

    @Test
    fun `cancellation passes through`() {
        assertThrows(CancellationException::class.java) { heroErrors { throw CancellationException() } }
    }
}
