package com.littleheroes.feature.map

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.IslandPlace
import com.littleheroes.core.data.IslandRepository
import com.littleheroes.core.data.IslandToy
import com.littleheroes.core.data.Recorded
import com.littleheroes.core.data.Season
import kotlinx.coroutines.launch

/** What a kid can tap: a toy, or a place by its kind and ID. */
internal sealed interface Pick {
    data class Toy(val toy: IslandToy) : Pick
    data class Place(val key: String) : Pick
}

internal val IslandPlace.pick get() = Pick.Place("$kind $id")

internal class ExploreViewModel(private val repository: IslandRepository) : ViewModel() {
    val island = repository.island

    var picked by mutableStateOf<Pick?>(null)
        private set

    var finding by mutableStateOf<Pick?>(null)
        private set

    var failed by mutableStateOf<Pick?>(null)
        private set

    /** What the finds of this visit brought. */
    var results by mutableStateOf(emptyMap<Pick, Recorded>())
        private set

    fun pick(pick: Pick) {
        picked = pick
        failed = null
    }

    fun find(place: IslandPlace) {
        if (finding != null || place.isFound) return
        val pick = place.pick
        // It stays in the panel, so the kid sees what it was.
        picked = pick
        failed = null
        finding = pick
        viewModelScope.launch {
            try {
                results += pick to repository.find(place)
            } catch (_: HeroException) {
                failed = pick
            } finally {
                finding = null
            }
        }
    }

    fun play(toy: IslandToy) {
        picked = Pick.Toy(toy)
        try {
            repository.play(toy)
        } catch (_: HeroException) {
            // The kid was just signed out here. The screen is about to go.
        }
    }

    fun changeSeason(season: Season) = try {
        repository.changeSeason(season)
    } catch (_: HeroException) {
        // As above.
    }
}
