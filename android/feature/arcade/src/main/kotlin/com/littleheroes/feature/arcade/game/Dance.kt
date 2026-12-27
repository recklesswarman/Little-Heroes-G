package com.littleheroes.feature.arcade.game

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.littleheroes.core.contract.LearningLevel

/**
 * One dance with Rex, from start to end: four moves, each with its own time
 * (startMovementRoutine and handleRhythmPadPress in src/views/DancePartyView.js).
 *
 * @param freezes for each move, whether it is the freeze. The clock waits there until the kid is ready.
 */
class DanceRound(level: LearningLevel, private val freezes: List<Boolean>) {
    val moveSeconds = when (level) {
        LearningLevel.Easy -> 15
        LearningLevel.Medium -> 18
        LearningLevel.Hard -> 22
    }
    val clock = Countdown(moveSeconds)
    var move by mutableIntStateOf(0)
        private set
    var frozen by mutableStateOf(freezes.first())
        private set
    var over by mutableStateOf(false)
        private set

    /** 0 to 100. At 100, Super can be pressed. */
    var groove by mutableIntStateOf(0)
        private set
    var supers by mutableIntStateOf(0)
        private set
    val superReady: Boolean get() = groove >= 100
    val moves: Int get() = freezes.size
    var onCue: (GameCue) -> Unit = {}

    fun step(seconds: Float) {
        if (over || frozen) return
        clock.step(seconds)
        if (clock.done) next()
    }

    fun next() {
        if (over) return
        if (move >= moves - 1) {
            over = true
            onCue(GameCue.Win)
            return
        }
        move++
        clock.restart(moveSeconds)
        frozen = freezes[move]
        onCue(GameCue.Turn)
    }

    fun unfreeze() {
        frozen = false
    }

    fun beat() {
        if (over || frozen) return
        groove = minOf(100, groove + 15)
        onCue(GameCue.Pop)
    }

    fun superMove() {
        if (over || frozen || !superReady) return
        supers++
        groove = 20
        onCue(GameCue.BigPop)
    }
}
