package com.littleheroes.feature.signin

import android.app.Activity
import androidx.annotation.StringRes
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Reason
import kotlinx.coroutines.launch

/**
 * Keeps what was typed through a rotation, in memory only. Nothing here may move to saved
 * state: Android writes that to disk, and these are passwords and codes.
 */
internal class SignInModel(private val services: HeroServices, private val sheet: CredentialSheet) : ViewModel() {
    val email = TextFieldState()
    val password = TextFieldState()
    val householdCode = TextFieldState()
    val pairingCode = TextFieldState()

    var resetting by mutableStateOf(false)
        private set
    var resetSent by mutableStateOf(false)
        private set
    var showPairing by mutableStateOf(false)
        private set
    var busy by mutableStateOf(false)
        private set
    var problem by mutableStateOf<Problem?>(null)
        private set

    fun signIn() {
        val address = email.text.trim().toString()
        val secret = password.text.toString()
        if (address.isEmpty() || secret.isEmpty()) return complain(R.string.signin_fill_both)
        attempt(::signInWords) { services.account.signInWithEmail(address, secret) }
    }

    fun signInWithGoogle(activity: Activity, clientId: String) = attempt(::signInWords) {
        val token = try {
            sheet.googleIdToken(activity, clientId)
        } catch (e: HeroException) {
            if (e.reason == Reason.NoLongerThere) return@attempt complain(R.string.signin_no_google)
            throw e
        }
        if (token != null) services.account.signInWithGoogle(token)
    }

    fun openReset(open: Boolean) {
        resetting = open
        resetSent = false
        problem = null
    }

    fun sendReset() {
        val address = email.text.trim().toString()
        if (address.isEmpty()) return complain(R.string.reset_fill)
        resetSent = false
        attempt(::signInWords) {
            try {
                services.account.sendPasswordReset(address)
            } catch (e: HeroException) {
                // Don't tell a stranger which emails have an account.
                if (e.reason != Reason.NoLongerThere) throw e
            }
            resetSent = true
        }
    }

    fun openPairing() {
        showPairing = true
    }

    fun join() = joinWith(services.account::joinHousehold)

    fun joinAsKid() = joinWith(services.account::joinAsKid)

    private fun joinWith(join: suspend (code: String, pairingToken: String?) -> Unit) {
        val code = householdCode.text.filterNot(Char::isWhitespace).toString().uppercase()
        val token = pairingCode.text.filterNot(Char::isWhitespace).toString()
        if (!HOUSEHOLD_CODE.matches(code)) return complain(R.string.join_bad_code)
        attempt(::joinWords) { join(code, token.ifEmpty { null }) }
    }

    fun useAnotherAccount() = attempt({ null }) {
        services.account.signOut()
        clear()
    }

    fun clearPassword() = password.clearText()

    fun clear() {
        listOf(email, password, householdCode, pairingCode).forEach { it.clearText() }
        showPairing = false
        openReset(false)
    }

    private fun signInWords(reason: Reason): Int? = when (reason) {
        Reason.WrongSecret -> R.string.signin_wrong
        Reason.TooManyTries -> R.string.signin_too_many
        Reason.NotAllowed -> R.string.signin_not_allowed
        else -> null
    }

    private fun joinWords(reason: Reason): Int? = when (reason) {
        // The server doesn't say which of the two codes was wrong.
        Reason.WrongSecret, Reason.NotAllowed, Reason.NoLongerThere -> {
            showPairing = true
            R.string.join_wrong
        }
        Reason.TooManyTries -> R.string.signin_too_many
        else -> null
    }

    private fun complain(@StringRes text: Int) {
        problem = Problem(text)
    }

    private fun attempt(words: (Reason) -> Int?, action: suspend () -> Unit) {
        if (busy) return
        busy = true
        problem = null
        viewModelScope.launch {
            try {
                action()
            } catch (e: HeroException) {
                problem = e.toProblem(words)
            } finally {
                busy = false
            }
        }
    }

    private companion object {
        /** Same rule as usableHouseholdCode on the web. */
        val HOUSEHOLD_CODE = Regex("[A-Z0-9_-]{4,32}")
    }
}
