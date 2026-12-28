package com.littleheroes.feature.screentime

import androidx.annotation.StringRes
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.Bedtime
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.KidScreenTime
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.ScreenRules
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** What the page tells the parent after a change. */
internal data class Note(@param:StringRes val text: Int, val isError: Boolean = false)

internal data class ScreenTimeState(
    /** Null until the first answer. */
    val kids: List<KidScreenTime>? = null,
    val offline: Boolean = false,
    val picked: String? = null,
    /** Rules changed on this page and not yet saved, by kid ID. */
    val drafts: Map<String, ScreenRules> = emptyMap(),
    val busy: Boolean = false,
    val note: Note? = null,
    val bedtime: Bedtime? = null,
) {
    val kid: KidScreenTime? get() = kids?.let { all -> all.find { it.kid.id == picked } ?: all.firstOrNull() }
    val rules: ScreenRules? get() = kid?.let { drafts[it.kid.id] ?: it.rules }
    val canSave: Boolean get() = !busy && kid != null && rules != kid?.rules
}

internal class ScreenTimeViewModel(private val services: HeroServices) : ViewModel() {
    private val _state = MutableStateFlow(ScreenTimeState())
    val state: StateFlow<ScreenTimeState> = _state.asStateFlow()
    private var watching: Job? = null

    init {
        watch()
        viewModelScope.launch {
            services.security.bedtime.catch { }.collect { bedtime -> _state.update { it.copy(bedtime = bedtime) } }
        }
    }

    fun retry() = watch()

    private fun watch() {
        watching?.cancel()
        _state.update { it.copy(offline = false) }
        watching = viewModelScope.launch {
            // Without a connection the data layer may simply stay quiet.
            val slow = launch {
                delay(SLOW_MS)
                _state.update { it.copy(offline = it.kids == null) }
            }
            services.screenTime.kids
                .catch {
                    slow.cancel()
                    _state.update { it.copy(offline = it.kids == null) }
                }
                .collect { kids -> _state.update { it.copy(kids = kids, offline = false) } }
        }
    }

    fun pick(kidId: String) = _state.update { it.copy(picked = kidId, note = null) }

    fun edit(change: ScreenRules.() -> ScreenRules) = _state.update { state ->
        val kid = state.kid ?: return@update state
        val rules = (state.rules ?: return@update state).change()
        state.copy(drafts = state.drafts + (kid.kid.id to rules), note = null)
    }

    fun add(minutes: Int) = act { services.screenTime.addMinutes(it.kid, minutes) }

    fun setPaused(paused: Boolean) = act { services.screenTime.setPaused(it.kid, paused) }

    fun save() {
        if (!_state.value.canSave) return
        val rules = _state.value.rules ?: return
        act(done = R.string.screen_saved_rules) { kid ->
            services.screenTime.setRules(kid.kid, rules).also {
                _state.update { state -> state.copy(drafts = state.drafts - kid.kid.id) }
            }
        }
    }

    /** One change at a time. [change] returns false while it still waits for a connection. */
    private fun act(@StringRes done: Int? = null, change: suspend (KidScreenTime) -> Boolean) {
        val kid = _state.value.kid ?: return
        if (_state.value.busy) return
        _state.update { it.copy(busy = true, note = null) }
        viewModelScope.launch {
            val note = try {
                if (change(kid)) done?.let { Note(it) } else Note(R.string.screen_waiting)
            } catch (e: HeroException) {
                Note(problem(e.reason), isError = true)
            }
            _state.update { it.copy(busy = false, note = note) }
        }
    }

    private fun problem(reason: Reason): Int = when (reason) {
        Reason.Offline -> R.string.screen_problem_offline
        Reason.TooManyTries -> R.string.screen_problem_many
        Reason.Cancelled -> R.string.screen_problem_locked
        Reason.NotAllowed -> R.string.screen_problem_not_allowed
        Reason.NoLongerThere -> R.string.screen_problem_gone
        Reason.Refused, Reason.WrongSecret, Reason.Unknown -> R.string.screen_problem_unknown
    }

    private companion object {
        const val SLOW_MS = 10_000L
    }
}
