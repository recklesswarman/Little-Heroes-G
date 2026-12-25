package com.littleheroes.feature.security

import androidx.annotation.StringRes
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** Never holds the PIN itself, so it can't end up in a log. */
internal data class PinState(
    @param:StringRes val firstProblem: Int? = null,
    @param:StringRes val secondProblem: Int? = null,
    val saving: Boolean = false,
    val saved: Boolean = false,
    val note: Note? = null,
)

internal class PinViewModel(private val services: HeroServices) : ViewModel() {
    // Kept here and not in rememberTextFieldState, which writes the text to the phone's saved state.
    val first = TextFieldState()
    val second = TextFieldState()

    private val _state = MutableStateFlow(PinState())
    val state: StateFlow<PinState> = _state.asStateFlow()

    fun save() {
        if (_state.value.saving || _state.value.saved) return
        val pin = first.text.toString()
        val firstProblem = pinProblem(pin)
        val secondProblem = R.string.security_pin_mismatch.takeIf { firstProblem == null && second.text.toString() != pin }
        if (secondProblem != null) second.clearText()
        if (firstProblem != null || secondProblem != null) {
            _state.value = PinState(firstProblem, secondProblem)
            return
        }
        _state.value = PinState(saving = true)
        viewModelScope.launch {
            try {
                services.security.setPin(pin)
                forget()
                _state.value = PinState(saved = true)
            } catch (e: HeroException) {
                _state.value = PinState(note = e.toNote())
            }
        }
    }

    fun closeNote() = _state.update { it.copy(note = null) }

    override fun onCleared() = forget()

    private fun forget() {
        first.clearText()
        second.clearText()
    }
}

/** The server checks only the length. The rest keeps out what a kid would try first. */
@StringRes
internal fun pinProblem(pin: String): Int? {
    if (pin.length !in 4..8 || pin.any { it !in '0'..'9' }) return R.string.security_pin_length
    val steps = pin.zipWithNext { a, b -> b - a }.distinct()
    return R.string.security_pin_easy.takeIf { steps.size == 1 && steps.single() in -1..1 }
}
