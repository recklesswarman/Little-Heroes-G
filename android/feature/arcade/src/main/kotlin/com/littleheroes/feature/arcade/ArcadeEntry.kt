package com.littleheroes.feature.arcade

import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidEntry
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.feature.workout.WorkoutScreen

/**
 * Games and dances. The detail is the web's name of a game or dance: `memory_match` opens the
 * shelf with it picked, and `memory_match/hard` plays it. `workout` is Dino Workout.
 */
val arcadeEntry = KidEntry(ready = true, fullScreen = { Playing.of(it) != null || it == WORKOUT }) { scope, detail ->
    val playing = Playing.of(detail)
    fun open(detail: String) = scope.nav.open(KidPlace(KidArea.Arcade, detail))
    if (detail == WORKOUT) {
        WorkoutScreen(scope)
    } else if (playing == null) {
        ArcadeScreen(scope, choicesFor(detail), onPlay = { open(it.detail) }, onWorkout = { open(WORKOUT) })
    } else {
        RoundScreen(scope, playing, onClose = { open(playing.key) })
    }
}

private const val WORKOUT = "workout"

/** What a kid plays now, and how hard. */
internal sealed interface Playing {
    val key: String
    val level: LearningLevel
    val detail get() = "$key/${level.key}"

    data class Game(val game: ArcadeGame, override val level: LearningLevel) : Playing {
        override val key get() = game.key
    }

    data class Dancing(val dance: Dance, override val level: LearningLevel) : Playing {
        override val key get() = dance.key
    }

    companion object {
        fun of(detail: String?): Playing? {
            val key = detail?.substringBefore('/')
            val level = LearningLevel.entries.find { it.key == detail?.substringAfter('/', "") } ?: return null
            return ArcadeGame.entries.find { it.key == key }?.let { Game(it, level) }
                ?: Dance.entries.find { it.key == key }?.let { Dancing(it, level) }
        }
    }
}

internal fun choicesFor(detail: String?): Choices {
    val game = ArcadeGame.entries.find { it.key == detail }
    val dance = Dance.entries.find { it.key == detail }
    return when {
        game != null -> Choices(game = game)
        dance != null || detail == "dance" -> Choices(ArcadeSide.Dance, dance = dance ?: Dance.Morning)
        else -> Choices()
    }
}
