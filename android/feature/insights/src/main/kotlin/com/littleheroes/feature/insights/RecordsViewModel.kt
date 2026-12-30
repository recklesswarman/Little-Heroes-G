package com.littleheroes.feature.insights

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Records
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

internal data class RecordsState(
    /** Null until the first answer. */
    val records: Records? = null,
    val offline: Boolean = false,
    /** Null for all kids. */
    val kidId: String? = null,
    val days: Int = 7,
)

internal class RecordsViewModel(private val services: HeroServices) : ViewModel() {
    private val _state = MutableStateFlow(RecordsState())
    val state: StateFlow<RecordsState> = _state.asStateFlow()
    private var watching: Job? = null

    init {
        watch()
    }

    fun retry() = watch()

    fun pickKid(kidId: String?) = _state.update { it.copy(kidId = kidId) }

    fun pickDays(days: Int) = _state.update { it.copy(days = days) }

    private fun watch() {
        watching?.cancel()
        _state.update { it.copy(offline = false) }
        watching = viewModelScope.launch {
            // Without a connection the data layer may simply stay quiet.
            val slow = launch {
                delay(SLOW_MS)
                _state.update { it.copy(offline = it.records == null) }
            }
            services.insights.records
                .catch {
                    slow.cancel()
                    _state.update { it.copy(offline = it.records == null) }
                }
                .collect { records -> _state.update { it.copy(records = records, offline = false) } }
        }
    }

    private companion object {
        const val SLOW_MS = 10_000L
    }
}
