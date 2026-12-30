package com.littleheroes.feature.studio

import androidx.annotation.StringRes
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.StudioKind
import com.littleheroes.core.data.StudioThing
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

internal data class Note(@param:StringRes val text: Int, val name: String? = null, val isError: Boolean = false)

internal enum class Shelf(@param:StringRes val words: Int, private vararg val kinds: StudioKind) {
    All(R.string.studio_all, *StudioKind.entries.toTypedArray()),
    Pets(R.string.studio_pets, StudioKind.PetGear, StudioKind.Toy, StudioKind.Snack),
    Hq(R.string.studio_hq, StudioKind.Furniture, StudioKind.Badge, StudioKind.Trophy),
    Quests(R.string.studio_quests, StudioKind.Weapon, StudioKind.HeroGear, StudioKind.Villain);

    fun has(thing: StudioThing) = thing.kind in kinds
}

internal data class ThingsState(
    /** Null until they have loaded. */
    val things: List<StudioThing>? = null,
    val kids: List<Kid> = emptyList(),
    /** By the ID of a gift, the kids who never got it. */
    val notReceived: Map<String, List<String>> = emptyMap(),
    val isOffline: Boolean = false,
    val shelf: Shelf = Shelf.All,
    val isBusy: Boolean = false,
    val note: Note? = null,
) {
    val shown: List<StudioThing> get() = things.orEmpty().filter(shelf::has)
}

internal class ThingsViewModel(private val services: HeroServices) : ViewModel() {
    private val _state = MutableStateFlow(ThingsState())
    val state: StateFlow<ThingsState> = _state.asStateFlow()
    private var watching: Job? = null

    init {
        viewModelScope.launch { services.family.kids.catch { }.collect { kids -> _state.update { it.copy(kids = kids) } } }
        viewModelScope.launch { services.studio.notReceived.catch { }.collect { missing -> _state.update { it.copy(notReceived = missing) } } }
        retry()
    }

    fun retry() {
        watching?.cancel()
        _state.update { it.copy(isOffline = false) }
        watching = viewModelScope.launch {
            launch {
                delay(10_000)
                _state.update { it.copy(isOffline = it.things == null) }
            }
            services.studio.things.catch { _state.update { it.copy(isOffline = it.things == null) } }
                .collect { things -> _state.update { it.copy(things = things, isOffline = false) } }
        }
    }

    fun show(shelf: Shelf) = _state.update { it.copy(shelf = shelf, note = null) }

    fun giveAgain(thing: StudioThing) = change { services.studio.giveAgain(thing); Note(R.string.studio_given_again, thing.name) }

    fun takeBack(thing: StudioThing) = change { services.studio.takeBack(thing); Note(R.string.studio_taken_back, thing.name) }

    private fun change(work: suspend () -> Note) {
        if (_state.value.isBusy) return
        _state.update { it.copy(isBusy = true, note = null) }
        viewModelScope.launch {
            val note = try {
                work()
            } catch (e: HeroException) {
                e.toNote()
            }
            _state.update { it.copy(isBusy = false, note = note) }
        }
    }
}
