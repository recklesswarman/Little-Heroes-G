package com.littleheroes.feature.security

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.Bedtime
import com.littleheroes.core.data.FamilyDevice
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Passkey
import com.littleheroes.core.data.Reason
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

internal data class SecurityState(
    val devices: Load<List<FamilyDevice>> = Load.Loading,
    val bedtime: Load<Bedtime> = Load.Loading,
    val pinIsSet: Boolean = true,
    /** The signed-in parent's passkeys, on any device. */
    val passkeys: Load<List<Passkey>> = Load.Loading,
    /** Which of them this phone uses. */
    val madeHere: String? = null,
    val fingerprintBusy: Boolean = false,
    /** Waiting for a yes. */
    val asking: Question? = null,
    /** What is being logged out or removed right now: a device's uid or a passkey's ID. */
    val leaving: Set<String> = emptySet(),
    val note: Note? = null,
) {
    val fingerprintOn get() = passkeys.value.orEmpty().any { it.id == madeHere }
    val otherPasskeys get() = passkeys.value.orEmpty().filterNot { it.id == madeHere }
}

internal sealed interface Question {
    data class LogOut(val device: FamilyDevice) : Question
    data class RemovePasskey(val passkey: Passkey) : Question
    data object FingerprintOff : Question
}

internal class SecurityViewModel(private val services: HeroServices, private val phone: PhonePasskeys) : ViewModel() {
    private val security = services.security
    private val tries = MutableStateFlow(0)
    private val _state = MutableStateFlow(SecurityState())
    val state: StateFlow<SecurityState> = _state.asStateFlow()

    init {
        viewModelScope.launch {
            security.devices.load(tries).collect { devices -> _state.update { it.copy(devices = devices) } }
        }
        viewModelScope.launch {
            security.bedtime.load(tries).collect { bedtime -> _state.update { it.copy(bedtime = bedtime) } }
        }
        viewModelScope.launch {
            try {
                val isSet = services.unlock.isPinSet()
                _state.update { it.copy(pinIsSet = isSet) }
            } catch (_: HeroException) {
                // Only the wording depends on it.
            }
        }
        loadPasskeys()
    }

    fun retryDevices() = tries.update { it + 1 }

    fun loadPasskeys() {
        _state.update { it.copy(passkeys = Load.Loading) }
        viewModelScope.launch {
            val madeHere = phone.madeHere()
            val passkeys = try {
                Load.Ready(security.passkeys())
            } catch (_: HeroException) {
                Load.Offline
            }
            _state.update { it.copy(passkeys = passkeys, madeHere = madeHere) }
        }
    }

    fun turnFingerprintOn(activity: Context) = fingerprint {
        val made = try {
            phone.create(activity, security.passkeyCreationJson()) ?: return@fingerprint
        } catch (e: PasskeyException) {
            if (e.problem != PasskeyProblem.AlreadyHere || !useTheOneHere(activity)) throw e
            return@fingerprint
        }
        val label = _state.value.devices.value?.firstOrNull { it.isThisDevice }?.label?.ifBlank { null } ?: phone.phoneName
        security.addPasskey(made.responseJson, label)
        phone.rememberMadeHere(made.id)
        _state.update {
            val all = it.passkeys.value.orEmpty().filterNot { old -> old.id == made.id } + Passkey(made.id, label, null)
            it.copy(passkeys = Load.Ready(all), madeHere = made.id)
        }
    }

    /** From before the app was installed again, or made on the website. True once the server accepted it. */
    private suspend fun useTheOneHere(activity: Context): Boolean {
        val all = security.passkeys()
        _state.update { it.copy(passkeys = Load.Ready(all)) }
        val used = phone.use(activity, services.unlock.passkeyRequestJson()) ?: return false
        if (all.none { it.id == used.id }) return false
        services.unlock.unlockWithPasskey(used.responseJson)
        phone.rememberMadeHere(used.id)
        _state.update { it.copy(madeHere = used.id) }
        return true
    }

    /** It may also be the website's passkey, or another device's, so this asks first. */
    fun askFingerprintOff() {
        if (!_state.value.fingerprintBusy) ask(Question.FingerprintOff)
    }

    private fun turnFingerprintOff() = fingerprint {
        val id = _state.value.madeHere ?: return@fingerprint
        remove(id)
        phone.rememberMadeHere(null)
        _state.update { it.copy(madeHere = null) }
    }

    private fun fingerprint(change: suspend () -> Unit) {
        if (_state.value.fingerprintBusy) return
        _state.update { it.copy(fingerprintBusy = true, note = null) }
        viewModelScope.launch {
            val note = try {
                change()
                null
            } catch (e: PasskeyException) {
                problem(
                    when (e.problem) {
                        PasskeyProblem.AlreadyHere -> R.string.security_fingerprint_already
                        PasskeyProblem.NoPlaceToSave -> R.string.security_fingerprint_no_place
                        PasskeyProblem.Interrupted -> R.string.security_fingerprint_interrupted
                        PasskeyProblem.Refused -> R.string.security_fingerprint_not_yet
                    },
                )
            } catch (e: HeroException) {
                val turningOn = !_state.value.fingerprintOn
                val refused = e.reason == Reason.Refused || e.reason == Reason.NotAllowed
                if (turningOn && refused) problem(R.string.security_fingerprint_not_yet) else e.toNote()
            }
            _state.update { it.copy(fingerprintBusy = false, note = note) }
        }
    }

    fun ask(question: Question) = _state.update { it.copy(asking = question, note = null) }

    fun answerNo() = _state.update { it.copy(asking = null) }

    fun answerYes() {
        val question = _state.value.asking ?: return
        _state.update { it.copy(asking = null) }
        when (question) {
            is Question.LogOut -> leave(question.device.uid) {
                goneIsFine { security.signOutDevice(question.device) }
                Note(R.string.security_logged_out, name = question.device.label.ifBlank { null })
                    .takeIf { it.name != null }
            }
            is Question.RemovePasskey -> leave(question.passkey.id) {
                remove(question.passkey.id)
                null
            }
            Question.FingerprintOff -> turnFingerprintOff()
        }
    }

    private fun leave(id: String, action: suspend () -> Note?) {
        _state.update { it.copy(leaving = it.leaving + id) }
        viewModelScope.launch {
            val note = try {
                action()
            } catch (e: HeroException) {
                e.toNote()
            }
            _state.update { it.copy(leaving = it.leaving - id, note = note) }
        }
    }

    private suspend fun remove(passkeyId: String) {
        goneIsFine { security.removePasskey(passkeyId) }
        _state.update { state ->
            state.copy(passkeys = Load.Ready(state.passkeys.value.orEmpty().filterNot { it.id == passkeyId }))
        }
    }

    /** Removing something that another phone already removed has worked. */
    private suspend fun goneIsFine(action: suspend () -> Unit) = try {
        action()
    } catch (e: HeroException) {
        if (e.reason != Reason.NoLongerThere) throw e
        Unit
    }

    fun pinSaved() = _state.update { it.copy(pinIsSet = true, note = Note(R.string.security_pin_saved)) }

    fun closeNote() = _state.update { it.copy(note = null) }
}
