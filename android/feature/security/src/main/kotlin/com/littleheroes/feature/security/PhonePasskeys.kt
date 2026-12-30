package com.littleheroes.feature.security

import android.content.Context
import android.os.Build
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.CreateCredentialInterruptedException
import androidx.credentials.exceptions.CreateCredentialNoCreateOptionException
import androidx.credentials.exceptions.CreateCredentialProviderConfigurationException
import androidx.credentials.exceptions.CreateCredentialUnsupportedException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.domerrors.InvalidStateError
import androidx.credentials.exceptions.domerrors.NotAllowedError
import androidx.credentials.exceptions.publickeycredential.CreatePublicKeyCredentialDomException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.IOException

/** A passkey Android just made or used, with its answer for the server. */
internal class PhonePasskey(val id: String, val responseJson: String)

internal enum class PasskeyProblem { AlreadyHere, NoPlaceToSave, Interrupted, Refused }

internal class PasskeyException(val problem: PasskeyProblem, cause: Throwable? = null) : Exception(problem.name, cause)

/** Android's passkey sheet, and which passkey was made on this phone. */
internal interface PhonePasskeys {
    val phoneName: String

    /** Null when the parent closed Android's sheet. Otherwise throws only [PasskeyException]. */
    suspend fun create(activity: Context, requestJson: String): PhonePasskey?

    /** Asks for the fingerprint with a passkey this phone already has. Null when that isn't possible or the parent closed the sheet. */
    suspend fun use(activity: Context, requestJson: String): PhonePasskey?

    /** The server's list doesn't say which phone a passkey is on, so the phone remembers its own. */
    suspend fun madeHere(): String?
    suspend fun rememberMadeHere(id: String?)
}

internal class AndroidPasskeys(private val app: Context) : PhonePasskeys {
    override val phoneName: String = Build.MODEL

    override suspend fun create(activity: Context, requestJson: String): PhonePasskey? = try {
        val made = CredentialManager.create(activity)
            .createCredential(activity, CreatePublicKeyCredentialRequest(requestJson))
        val json = (made as CreatePublicKeyCredentialResponse).registrationResponseJson
        PhonePasskey(JSONObject(json).getString("id"), json)
    } catch (e: CreateCredentialException) {
        problemOf(e)?.let { throw PasskeyException(it, e) }
    } catch (e: JSONException) {
        throw PasskeyException(PasskeyProblem.Refused, e)
    } catch (e: IllegalArgumentException) {
        // The request is checked before Android sees it.
        throw PasskeyException(PasskeyProblem.Refused, e)
    }

    override suspend fun use(activity: Context, requestJson: String): PhonePasskey? = try {
        val used = CredentialManager.create(activity)
            .getCredential(activity, GetCredentialRequest(listOf(GetPublicKeyCredentialOption(requestJson)))).credential
        (used as? PublicKeyCredential)?.authenticationResponseJson?.let { PhonePasskey(JSONObject(it).getString("id"), it) }
    } catch (_: GetCredentialException) {
        null
    } catch (_: JSONException) {
        null
    } catch (_: IllegalArgumentException) {
        null
    }

    // Left out of backups: on a new phone, the old phone's passkey is not "this phone's".
    private val file get() = File(app.noBackupFilesDir, "passkey_made_here")

    override suspend fun madeHere(): String? = withContext(Dispatchers.IO) {
        try {
            file.takeIf { it.exists() }?.readText()
        } catch (_: IOException) {
            null
        }
    }

    override suspend fun rememberMadeHere(id: String?): Unit = withContext(Dispatchers.IO) {
        try {
            if (id == null) file.delete() else file.writeText(id)
        } catch (_: IOException) {
            // The passkey still works. It shows in the list instead of on the switch.
        }
    }
}

/** Null when the parent closed the sheet, which is not a problem. */
internal fun problemOf(e: CreateCredentialException): PasskeyProblem? = when (e) {
    is CreateCredentialCancellationException -> null
    is CreateCredentialInterruptedException -> PasskeyProblem.Interrupted
    is CreateCredentialNoCreateOptionException,
    is CreateCredentialUnsupportedException,
    is CreateCredentialProviderConfigurationException,
    -> PasskeyProblem.NoPlaceToSave
    is CreatePublicKeyCredentialDomException -> when (e.domError) {
        is InvalidStateError -> PasskeyProblem.AlreadyHere
        // What password managers report for a closed sheet.
        is NotAllowedError -> null
        else -> PasskeyProblem.Refused
    }
    else -> PasskeyProblem.Refused
}
