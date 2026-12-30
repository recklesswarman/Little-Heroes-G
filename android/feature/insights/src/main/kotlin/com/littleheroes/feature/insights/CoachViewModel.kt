package com.littleheroes.feature.insights

import androidx.annotation.StringRes
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.Coaching
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.NewReward
import com.littleheroes.core.data.Reason
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID

/** Which week of whom. */
internal data class Asked(val kidId: String? = null, val weeksAgo: Int = 0)

internal data class CoachState(
    val kids: List<Kid> = emptyList(),
    val asked: Asked = Asked(),
    /** Kept while the page is open, so going back to a week doesn't ask again. */
    val written: Map<Asked, Coaching> = emptyMap(),
    val writing: Asked? = null,
    /** Habits and rewards added from a suggestion. */
    val added: Set<String> = emptySet(),
    @param:StringRes val problem: Int? = null,
)

internal class CoachViewModel(private val services: HeroServices) : ViewModel() {
    private val _state = MutableStateFlow(CoachState())
    val state: StateFlow<CoachState> = _state.asStateFlow()

    /** One per reward, so that trying again can't add it twice. */
    private val rewardIds = mutableMapOf<String, String>()

    init {
        viewModelScope.launch {
            services.family.kids.catch { }.collect { kids -> _state.update { it.copy(kids = kids) } }
        }
    }

    fun pick(asked: Asked) = _state.update { it.copy(asked = asked, problem = null) }

    fun write() {
        val asked = _state.value.asked
        if (_state.value.writing != null) return
        _state.update { it.copy(writing = asked, problem = null) }
        viewModelScope.launch {
            try {
                val coaching = services.coach.write(asked.kidId, asked.weeksAgo)
                _state.update { it.copy(writing = null, written = it.written + (asked to coaching)) }
            } catch (e: HeroException) {
                _state.update { it.copy(writing = null, problem = coachProblem(e.reason)) }
            }
        }
    }

    fun addHabit(kid: Kid, habit: String) = add("habit:${kid.id}:$habit") { services.coach.addFocusHabit(kid, habit) }

    fun addReward(title: String, kidId: String?, description: String) = add("reward:$kidId:$title") {
        // The web's price and picture for a suggested reward.
        services.rewards.addReward(
            NewReward(
                title, 50, "Experience", "camping", description,
                heroIds = setOfNotNull(kidId),
                clientId = rewardIds.getOrPut("$kidId:$title") { UUID.randomUUID().toString() },
            ),
        )
    }

    private fun add(what: String, change: suspend () -> Unit) {
        if (what in _state.value.added) return
        _state.update { it.copy(added = it.added + what, problem = null) }
        viewModelScope.launch {
            try {
                change()
            } catch (e: HeroException) {
                _state.update { it.copy(added = it.added - what, problem = coachProblem(e.reason)) }
            }
        }
    }
}

internal fun coachProblem(reason: Reason): Int = when (reason) {
    Reason.Offline -> R.string.coach_offline
    Reason.TooManyTries -> R.string.coach_many
    Reason.Cancelled -> R.string.coach_locked
    Reason.NotAllowed -> R.string.coach_not_allowed
    Reason.WrongSecret, Reason.NoLongerThere, Reason.Refused, Reason.Unknown -> R.string.coach_failed
}

internal data class Turn(val question: String, val answer: String? = null, @param:StringRes val problem: Int? = null)

internal class AskViewModel(private val services: HeroServices) : ViewModel() {
    private val _turns = MutableStateFlow(emptyList<Turn>())
    val turns: StateFlow<List<Turn>> = _turns.asStateFlow()
    val waiting get() = _turns.value.lastOrNull()?.let { it.answer == null && it.problem == null } == true

    fun ask(question: String): Boolean {
        val words = question.trim()
        if (words.isEmpty() || waiting) return false
        _turns.update { it + Turn(words) }
        viewModelScope.launch {
            val turn = try {
                Turn(words, services.coach.ask(words))
            } catch (e: HeroException) {
                Turn(words, problem = coachProblem(e.reason))
            }
            _turns.update { it.dropLast(1) + turn }
        }
        return true
    }
}
