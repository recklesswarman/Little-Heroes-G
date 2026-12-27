package com.littleheroes.feature.arcade

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.data.ArcadeKid
import com.littleheroes.core.data.KidServices
import com.littleheroes.core.data.PlayTime
import com.littleheroes.core.data.gameCoinsADay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update

internal enum class ArcadeSide { Games, Dance }

internal data class Choices(
    val side: ArcadeSide = ArcadeSide.Games,
    val game: ArcadeGame = ArcadeGame.Runner,
    val dance: Dance = Dance.Morning,
    /** Null: what the parent set. */
    val level: LearningLevel? = null,
)

/** The open shelf. */
internal data class Shelf(val kid: ArcadeKid, val time: PlayTime, val chosen: Choices) {
    val lock get() = time.lock
    val side get() = chosen.side
    val game get() = chosen.game
    val dance get() = chosen.dance
    val level get() = chosen.level ?: kid.level
    val coinsToday get() = gameCoinsADay - time.gameCoinsLeft
}

internal class ArcadeViewModel(services: KidServices, start: Choices) : ViewModel() {
    private val choices = MutableStateFlow(start)

    /** Null while it loads. */
    val shelf: StateFlow<Shelf?> = combine(services.arcade.kid, services.playTime.playTime, choices, ::Shelf)
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    fun show(side: ArcadeSide) = choices.update { it.copy(side = side) }
    fun pick(game: ArcadeGame) = choices.update { it.copy(game = game) }
    fun pick(dance: Dance) = choices.update { it.copy(side = ArcadeSide.Dance, dance = dance) }
    fun setLevel(level: LearningLevel) = choices.update { it.copy(level = level) }
}
