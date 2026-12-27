package com.littleheroes.feature.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

internal data class KidLevel(val kid: Kid, val level: LearningLevel)

internal data class LevelsState(
    val saved: Load<List<KidLevel>> = Load.Loading,
    /** What the parent just picked, by kid ID, while it is being saved. */
    val saving: Map<String, LearningLevel> = emptyMap(),
    /** By kid ID, so that it shows with the kid it is about. */
    val notes: Map<String, Note> = emptyMap(),
) {
    val shown: List<KidLevel>? get() = saved.value?.map { it.copy(level = saving[it.kid.id] ?: it.level) }
}

internal class LevelsViewModel(private val services: HeroServices) : ViewModel() {
    private val tries = MutableStateFlow(0)
    private val _state = MutableStateFlow(LevelsState())
    val state: StateFlow<LevelsState> = _state.asStateFlow()

    init {
        viewModelScope.launch {
            combine(services.family.kids, services.settings.levels) { kids, levels ->
                kids.map { KidLevel(it, levels[it.id] ?: LearningLevel.Medium) }
            }.load(tries).collect { saved -> _state.update { it.copy(saved = saved) } }
        }
    }

    fun retry() = tries.update { it + 1 }

    fun pick(kid: Kid, level: LearningLevel) {
        val now = _state.value
        if (kid.id in now.saving || now.saved.value?.find { it.kid.id == kid.id }?.level == level) return
        _state.update { it.copy(saving = it.saving + (kid.id to level), notes = it.notes - kid.id) }
        viewModelScope.launch {
            try {
                services.settings.setLevel(kid, level)
                _state.update { state -> state.finished(kid).copy(saved = state.saved.with(kid, level)) }
            } catch (e: HeroException) {
                _state.update { it.finished(kid).copy(notes = it.notes + (kid.id to e.toNote())) }
            }
        }
    }

    private fun LevelsState.finished(kid: Kid) = copy(saving = saving - kid.id)

    /** Shows the new level at once. The live list follows a moment later. */
    private fun Load<List<KidLevel>>.with(kid: Kid, level: LearningLevel): Load<List<KidLevel>> =
        value?.let { all -> Load.Ready(all.map { if (it.kid.id == kid.id) it.copy(level = level) else it }) } ?: this
}
