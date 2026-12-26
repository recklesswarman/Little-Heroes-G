package com.littleheroes.feature.security

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import kotlin.time.Duration.Companion.seconds

internal sealed interface PairState {
    data object Loading : PairState

    /** A plain class: a data class would print the code in logs. */
    class Code(val householdCode: String, val token: String, val secondsLeft: Long, val replacesOld: Boolean) : PairState
    data object RanOut : PairState
    data class Failed(val note: Note) : PairState
}

internal class PairViewModel(private val services: HeroServices, private val now: () -> Instant) : ViewModel() {
    private val _state = MutableStateFlow<PairState>(PairState.Loading)
    val state: StateFlow<PairState> = _state.asStateFlow()
    private var runsOutAt = Instant.MAX

    init {
        newCode()
    }

    fun newCode(replacesOld: Boolean = false) {
        _state.value = PairState.Loading
        viewModelScope.launch {
            _state.value = try {
                val code = services.security.createPairingCode()
                val got = now()
                // If this phone's clock is wrong, the server's time can look past or far away.
                runsOutAt = code.expiresAt.takeIf { it > got && it < got + CODE_LIFE } ?: (got + CODE_LIFE)
                PairState.Code(code.householdCode, code.token, secondsLeft(), replacesOld)
            } catch (e: HeroException) {
                PairState.Failed(e.toNote())
            }
        }
    }

    /** Runs only while the page is on screen, so codes aren't made for nobody. */
    suspend fun countDown() {
        while (true) {
            tick()
            delay(1.seconds)
        }
    }

    fun tick() {
        val shown = _state.value as? PairState.Code ?: return
        val left = secondsLeft()
        when {
            left > 0 -> _state.value = PairState.Code(shown.householdCode, shown.token, left, shown.replacesOld)
            // A new code needs an unlocked panel. Don't bring up the PIN screen by itself.
            services.unlock.unlockedUntil.value?.isAfter(now()) == true -> newCode(replacesOld = true)
            else -> _state.value = PairState.RanOut
        }
    }

    private fun secondsLeft() = Duration.between(now(), runsOutAt).seconds
}

private val CODE_LIFE = Duration.ofMinutes(15)
