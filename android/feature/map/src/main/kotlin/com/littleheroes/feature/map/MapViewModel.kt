package com.littleheroes.feature.map

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.KidServices
import com.littleheroes.core.data.MapStop
import com.littleheroes.core.data.QuestState
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** Done by the kid. A parent's yes can still be on its way. */
internal val MapStop.isDone get() = quest.state != QuestState.ToDo && quest.state != QuestState.TryAgain

internal class MapViewModel(private val kid: KidServices) : ViewModel() {
    val stops = kid.quests.stops

    /** The stop the kid tapped. Null: the next one to do. */
    var picked by mutableStateOf<String?>(null)
        private set

    /** Tapped, and the map doesn't show it yet. */
    var finishing by mutableStateOf<String?>(null)
        private set

    /** The stop that couldn't be saved. */
    var failed by mutableStateOf<String?>(null)
        private set

    fun pick(stop: MapStop) {
        picked = stop.quest.id
        failed = null
    }

    fun finish(stop: MapStop) {
        val quest = stop.quest
        if (finishing != null || !quest.canFinish) return
        // It stays in the panel, so the kid sees what became of it.
        picked = quest.id
        failed = null
        finishing = quest.id
        viewModelScope.launch {
            try {
                kid.quests.finish(quest)
                // The button stays put until the map has caught up, or a kid would tap it again.
                withTimeoutOrNull(CATCH_UP_MS) { stops.first { all -> all.none { it.quest.id == quest.id && it.quest.state == quest.state } } }
            } catch (_: HeroException) {
                failed = quest.id
            } finally {
                finishing = null
            }
        }
    }

    private companion object {
        const val CATCH_UP_MS = 5_000L
    }
}
