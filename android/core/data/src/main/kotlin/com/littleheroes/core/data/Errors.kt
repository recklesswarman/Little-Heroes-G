package com.littleheroes.core.data

import com.google.firebase.FirebaseNetworkException
import com.google.firebase.FirebaseTooManyRequestsException
import com.google.firebase.auth.FirebaseAuthInvalidCredentialsException
import com.google.firebase.auth.FirebaseAuthInvalidUserException
import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.firebase.functions.FirebaseFunctionsException
import com.google.firebase.storage.StorageException
import kotlinx.coroutines.CancellationException
import java.io.IOException

/** Runs [block] and turns whatever goes wrong into a [HeroException]. */
internal inline fun <T> heroErrors(block: () -> T): T =
    try {
        block()
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        throw e.toHeroException()
    }

internal fun Exception.toHeroException(): HeroException = when (this) {
    is HeroException -> this
    is FirebaseFunctionsException -> HeroException(ledgerReason(this), message, this)
    is FirebaseFirestoreException -> HeroException(firestoreReason(code), message, this)
    is FirebaseNetworkException, is IOException -> HeroException(Reason.Offline, cause = this)
    is StorageException -> HeroException(
        when (errorCode) {
            StorageException.ERROR_RETRY_LIMIT_EXCEEDED -> Reason.Offline
            StorageException.ERROR_NOT_AUTHENTICATED, StorageException.ERROR_NOT_AUTHORIZED -> Reason.NotAllowed
            else -> if (cause is IOException) Reason.Offline else Reason.Unknown
        },
        cause = this,
    )
    is FirebaseTooManyRequestsException -> HeroException(Reason.TooManyTries, cause = this)
    is FirebaseAuthInvalidUserException ->
        HeroException(if (errorCode == "ERROR_USER_DISABLED") Reason.NotAllowed else Reason.WrongSecret, cause = this)
    is FirebaseAuthInvalidCredentialsException -> HeroException(Reason.WrongSecret, cause = this)
    else -> HeroException(Reason.Unknown, cause = this)
}

private fun ledgerReason(e: FirebaseFunctionsException): Reason {
    val message = e.message.orEmpty()
    return when (e.code) {
        FirebaseFunctionsException.Code.UNAVAILABLE,
        FirebaseFunctionsException.Code.DEADLINE_EXCEEDED -> Reason.Offline
        FirebaseFunctionsException.Code.PERMISSION_DENIED -> if (isWrongSecret(message)) Reason.WrongSecret else Reason.NotAllowed
        FirebaseFunctionsException.Code.UNAUTHENTICATED -> Reason.NotAllowed
        FirebaseFunctionsException.Code.RESOURCE_EXHAUSTED -> Reason.TooManyTries
        FirebaseFunctionsException.Code.NOT_FOUND -> Reason.NoLongerThere
        FirebaseFunctionsException.Code.FAILED_PRECONDITION -> if (alreadyAnswered.containsMatchIn(message)) Reason.NoLongerThere else Reason.Refused
        FirebaseFunctionsException.Code.INVALID_ARGUMENT,
        FirebaseFunctionsException.Code.ALREADY_EXISTS,
        FirebaseFunctionsException.Code.OUT_OF_RANGE -> Reason.Refused
        // The SDK reports a lost connection as INTERNAL or UNKNOWN, with the real error as the cause.
        else -> if (e.cause is IOException || e.cause is FirebaseNetworkException) Reason.Offline else Reason.Unknown
    }
}

private fun firestoreReason(code: FirebaseFirestoreException.Code): Reason = when (code) {
    FirebaseFirestoreException.Code.UNAVAILABLE,
    FirebaseFirestoreException.Code.DEADLINE_EXCEEDED -> Reason.Offline
    FirebaseFirestoreException.Code.PERMISSION_DENIED,
    FirebaseFirestoreException.Code.UNAUTHENTICATED -> Reason.NotAllowed
    FirebaseFirestoreException.Code.NOT_FOUND -> Reason.NoLongerThere
    else -> Reason.Unknown
}

/*
 * The server uses "permission-denied" for a wrong PIN, an ended parent session and a stranger
 * alike, and sends no details, so only its message tells them apart (functions-ledger/src/auth.ts
 * and passkeys.ts).
 */

private val wrongSecrets = listOf(
    "Incorrect PIN",
    "Could not join household",
    "Unknown passkey credential",
    "Passkey verification failed",
    "Passkey signature invalid",
    "Passkey counter did not increase",
)

private fun isWrongSecret(message: String) = wrongSecrets.any { message.startsWith(it) }

/** From shared/ledger/core.js: the status in brackets says how it was answered. */
private val alreadyAnswered = Regex("""(?:request is not pending|hold is not authorized) \((\w+)\)""")

/** "approved", "rejected", "captured" or "voided", when that is why the server refused. */
internal val HeroException.earlierAnswer: String?
    get() = serverMessage?.let { alreadyAnswered.find(it) }?.groupValues?.get(1)

/** From functions-ledger/src/settings.ts: "The topic list is full (20)". */
private val listFull = Regex("""^The \w+ list is full \(""")

/** Another phone may have filled the list since this one last saw it. */
val HeroException.isListFull: Boolean
    get() = reason == Reason.Refused && serverMessage?.let { listFull.containsMatchIn(it) } == true

/** The parent session is missing or over. Entering the PIN again helps; for other refusals it doesn't. */
internal val HeroException.isSessionEnded: Boolean
    get() = reason == Reason.NotAllowed && serverMessage?.startsWith("Parent session ") == true
