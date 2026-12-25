package com.littleheroes.feature.signin

import android.app.Activity
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.Credential
import androidx.credentials.CredentialManager
import androidx.credentials.CredentialOption
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.ClearCredentialException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Reason
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext

/**
 * Android's own sheets for Google accounts and passkeys. Null means the parent closed the sheet.
 * Throws [HeroException], with [Reason.NoLongerThere] when there is nothing to pick from.
 */
interface CredentialSheet {
    suspend fun googleIdToken(activity: Activity, serverClientId: String): String?
    suspend fun passkeyResponse(activity: Activity, requestJson: String): String?
}

object AndroidCredentialSheet : CredentialSheet {
    override suspend fun googleIdToken(activity: Activity, serverClientId: String): String? {
        val credential = ask(activity) { GetSignInWithGoogleOption.Builder(serverClientId).build() } ?: return null
        if (credential !is CustomCredential || credential.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
            throw HeroException(Reason.Unknown)
        }
        return try {
            GoogleIdTokenCredential.createFrom(credential.data).idToken
        } catch (e: GoogleIdTokenParsingException) {
            throw HeroException(Reason.Unknown, cause = e)
        }
    }

    override suspend fun passkeyResponse(activity: Activity, requestJson: String): String? {
        val credential = ask(activity) { GetPublicKeyCredentialOption(requestJson) } ?: return null
        return (credential as? PublicKeyCredential)?.authenticationResponseJson ?: throw HeroException(Reason.Unknown)
    }

    private suspend fun ask(activity: Activity, option: () -> CredentialOption): Credential? = try {
        CredentialManager.create(activity).getCredential(activity, GetCredentialRequest(listOf(option()))).credential
    } catch (_: GetCredentialCancellationException) {
        null
    } catch (e: NoCredentialException) {
        throw HeroException(Reason.NoLongerThere, cause = e)
    } catch (e: GetCredentialException) {
        throw HeroException(Reason.Unknown, cause = e)
    } catch (e: IllegalArgumentException) {
        // The options from the server weren't usable.
        throw HeroException(Reason.Unknown, cause = e)
    }
}

/**
 * Locks and signs out. Google then asks again which account to use.
 * Signing out removes the screen that asked for it, which must not stop it halfway.
 */
suspend fun signOut(services: HeroServices, activity: Activity?) = withContext(NonCancellable) {
    services.unlock.lock()
    services.account.signOut()
    if (activity != null && activity.getString(R.string.google_server_client_id).isNotBlank()) {
        try {
            CredentialManager.create(activity).clearCredentialState(ClearCredentialStateRequest())
        } catch (_: ClearCredentialException) {
            // The parent is signed out either way.
        }
    }
}
