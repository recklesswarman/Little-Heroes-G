package com.littleheroes.feature.security

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.Bedtime
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.LocalTime

internal data class BedtimeState(
    val saved: Load<Bedtime> = Load.Loading,
    /** What the parent just chose, while it is being saved. */
    val saving: Bedtime? = null,
    val note: Note? = null,
) {
    val shown get() = saving ?: saved.value
}

internal class BedtimeViewModel(private val services: HeroServices) : ViewModel() {
    private val tries = MutableStateFlow(0)
    private val _state = MutableStateFlow(BedtimeState())
    val state: StateFlow<BedtimeState> = _state.asStateFlow()

    init {
        viewModelScope.launch {
            services.security.bedtime.load(tries).collect { saved -> _state.update { it.copy(saved = saved) } }
        }
    }

    fun retry() = tries.update { it + 1 }

    fun setEnabled(enabled: Boolean) = save { copy(enabled = enabled) }

    fun setStart(time: LocalTime) = save { copy(start = time) }

    fun setEnd(time: LocalTime) = save { copy(end = time) }

    /** The switch and both times always go to the server together. */
    private fun save(change: Bedtime.() -> Bedtime) {
        val old = _state.value
        val saved = old.saved.value ?: return
        val new = saved.change()
        if (old.saving != null) return
        if (new.start == new.end) {
            _state.update { it.copy(note = problem(R.string.security_bedtime_same)) }
            return
        }
        _state.update { it.copy(saving = new.takeIf { new != saved }, note = null) }
        if (new == saved) return
        viewModelScope.launch {
            try {
                services.security.setBedtime(new)
                _state.update { it.copy(saved = Load.Ready(new), saving = null, note = Note(R.string.security_bedtime_saved)) }
            } catch (e: HeroException) {
                val note = Note(R.string.security_bedtime_not_saved, because = e.toNote(), isError = true)
                _state.update { it.copy(saving = null, note = note) }
            }
        }
    }

    fun closeNote() = _state.update { it.copy(note = null) }
}
