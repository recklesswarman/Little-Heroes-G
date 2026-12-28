package com.littleheroes.feature.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.ChoreKind
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.ParentChore
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.Reminder
import com.littleheroes.core.data.Routines
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID

internal data class TasksState(
    val chores: Load<List<ParentChore>> = Load.Loading,
    val routines: Load<Routines> = Load.Loading,
    val kids: List<Kid> = emptyList(),
    val busy: Boolean = false,
    val note: Note? = null,
    /** Goes up each time something was done, so the page that asked can close. */
    val done: Int = 0,
)

internal class TasksViewModel(private val services: HeroServices) : ViewModel() {
    private val tries = MutableStateFlow(0)
    private val _state = MutableStateFlow(TasksState())
    val state: StateFlow<TasksState> = _state.asStateFlow()

    /** A new chore's ID. The same until it has been added, so trying again never adds it twice. */
    var newId = freshId()
        private set

    init {
        viewModelScope.launch {
            services.chores.chores.load(tries).collect { chores -> _state.update { it.copy(chores = chores) } }
        }
        viewModelScope.launch {
            services.chores.routines.load(tries).collect { routines -> _state.update { it.copy(routines = routines) } }
        }
        viewModelScope.launch {
            services.family.kids.load(tries).collect { kids -> _state.update { it.copy(kids = kids.value ?: it.kids) } }
        }
    }

    fun retry() = tries.update { it + 1 }

    /** A note belongs to the page it happened on. */
    fun leftPage() = _state.update { it.copy(note = null) }

    fun save(chore: ParentChore) = change(Note(R.string.tasks_saved, chore.title)) {
        services.chores.save(chore)
        if (chore.id == newId) newId = freshId()
    }

    fun remove(chore: ParentChore) = change(Note(R.string.tasks_deleted, chore.title)) { services.chores.remove(chore) }

    fun setBattleSeconds(seconds: Int) = change { services.chores.setBattleSeconds(seconds) }

    fun setCamera(level: String) = change { services.chores.setCameraSensitivity(level) }

    fun setTimers(mode: String) = change { services.chores.setTimers(mode) }

    fun setReminder(kid: Kid, reminder: Reminder, on: Boolean) = change { services.chores.setReminder(kid, reminder, on) }

    private fun change(done: Note? = null, action: suspend () -> Unit) {
        if (_state.value.busy) return
        _state.update { it.copy(busy = true, note = null) }
        viewModelScope.launch {
            try {
                action()
                _state.update { it.copy(busy = false, note = done, done = it.done + 1) }
            } catch (e: HeroException) {
                // The server's own refusal: this family's lists haven't been moved yet.
                val onWebsite = e.reason == Reason.Refused && e.serverMessage?.contains("on the website") == true
                val note = if (onWebsite) problem(R.string.tasks_on_website) else e.toNote()
                _state.update { it.copy(busy = false, note = note) }
            }
        }
    }

    private fun freshId() = "task_" + UUID.randomUUID().toString().filter { it.isLetterOrDigit() }.take(24)
}

/** The website's own kinds of picture for a new chore. */
internal val NEW_ICONS = listOf(
    "local_laundry_service" to R.string.tasks_icon_laundry,
    "menu_book" to R.string.tasks_icon_reading,
    "toys" to R.string.tasks_icon_toys,
    "park" to R.string.tasks_icon_outdoors,
    "pets" to R.string.tasks_icon_pets,
    "music_note" to R.string.tasks_icon_music,
    "cleaning_services" to R.string.tasks_icon_cleaning,
)

internal fun newChore(id: String) = ParentChore(ChoreKind.Chore, id, "", NEW_ICONS.first().first, "", "", false, emptySet(), 25, 10)
