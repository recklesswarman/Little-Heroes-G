package com.littleheroes.feature.signin

import android.app.Activity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.pinProblem
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

internal enum class PinStep { Enter, Choose, Repeat }

/** The PIN lives only in this object's memory, and only while the unlock screen is open. */
internal class UnlockModel(private val services: HeroServices, private val sheet: CredentialSheet) : ViewModel() {
    var pin by mutableStateOf("")
        private set
    var step by mutableStateOf(PinStep.Enter)
        private set
    var busy by mutableStateOf(false)
        private set
    var problem by mutableStateOf<Problem?>(null)
        private set

    private var chosen = ""
    private var opened = false
    private var pinCheck: Job? = null
    private var work: Job? = null

    val pinIsLongEnough get() = pin.length >= MIN_PIN

    /** Safe to call again after a rotation. */
    fun open() {
        if (opened) return
        opened = true
        pinCheck = viewModelScope.launch {
            val isSet = try {
                services.unlock.isPinSet()
            } catch (_: HeroException) {
                true // Entering the PIN then says what is wrong.
            }
            if (!isSet) goTo(PinStep.Choose)
        }
    }

    /** The screen is gone: forget everything. */
    fun closed() {
        pinCheck?.cancel()
        work?.cancel()
        opened = false
        busy = false
        problem = null
        goTo(PinStep.Enter)
    }

    fun cancel() {
        closed()
        services.unlock.cancelUnlock()
    }

    fun type(digit: Char) {
        if (busy || pin.length >= MAX_PIN) return
        problem = null
        pin += digit
    }

    fun deleteLast() {
        if (!busy) pin = pin.dropLast(1)
    }

    fun submit() {
        if (!pinIsLongEnough || busy) return
        when (step) {
            PinStep.Enter -> attempt(::pinWords) { services.unlock.unlockWithPin(pin) }
            PinStep.Choose -> {
                val first = pin
                if (pinProblem(first) != null) {
                    goTo(PinStep.Choose)
                    problem = Problem(R.string.unlock_easy)
                } else {
                    goTo(PinStep.Repeat)
                    chosen = first
                }
            }
            PinStep.Repeat -> if (pin == chosen) {
                attempt(::pinWords) {
                    services.security.setPin(pin)
                    // Saving the first PIN may already have opened the session.
                    if (services.unlock.unlockWanted.value) services.unlock.unlockWithPin(pin)
                }
            } else {
                goTo(PinStep.Choose)
                problem = Problem(R.string.unlock_no_match)
            }
        }
    }

    fun useFingerprint(activity: Activity) = attempt(::passkeyWords) {
        val response = sheet.passkeyResponse(activity, services.unlock.passkeyRequestJson())
        if (response != null) services.unlock.unlockWithPasskey(response)
    }

    private fun goTo(next: PinStep) {
        step = next
        pin = ""
        chosen = ""
    }

    private fun pinWords(reason: Reason): Int? = when (reason) {
        Reason.WrongSecret -> R.string.unlock_wrong
        else -> sharedWords(reason)
    }

    private fun passkeyWords(reason: Reason): Int? = when (reason) {
        Reason.NoLongerThere -> R.string.unlock_no_passkey
        Reason.WrongSecret, Reason.Unknown -> R.string.unlock_passkey_failed
        else -> sharedWords(reason)
    }

    private fun sharedWords(reason: Reason): Int? = when (reason) {
        Reason.TooManyTries -> R.string.unlock_too_many
        Reason.Offline -> R.string.unlock_offline
        Reason.NotAllowed -> R.string.unlock_not_allowed
        else -> null
    }

    private fun attempt(words: (Reason) -> Int?, action: suspend () -> Unit) {
        if (busy) return
        busy = true
        problem = null
        work = viewModelScope.launch {
            try {
                action()
            } catch (e: HeroException) {
                problem = e.toProblem(words)
                // Offline, the same PIN can be sent again.
                if (e.reason != Reason.Offline) pin = ""
            }
            busy = false
        }
    }

    companion object {
        const val MIN_PIN = 4
        const val MAX_PIN = 8
    }
}
