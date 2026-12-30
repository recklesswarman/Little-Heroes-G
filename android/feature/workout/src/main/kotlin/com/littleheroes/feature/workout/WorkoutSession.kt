package com.littleheroes.feature.workout

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

internal enum class Stage { Start, Ready, Go, Water, Done, Trophy }

internal data class WorkoutState(
    val stage: Stage = Stage.Start,
    /** All eight moves in a row, or one. */
    val isAll: Boolean = true,
    /** Which move it is, or the one just done during [Stage.Water]. */
    val move: Int = 0,
    val pace: Pace = Pace.Middle,
    /** Seconds left of the move or the break. */
    val left: Int = 0,
    /** Above 3 while the coach still explains. */
    val count: Int = 0,
    val isRunning: Boolean = true,
    /** What the coach says or just said. */
    val caption: Line? = null,
)

/** Coaches and music. */
internal interface WorkoutSound {
    val isTalking: Boolean
    var isVoiceOn: Boolean
    var isMusicOn: Boolean

    /** Gets the recordings for this move and the next one. */
    fun prepare(move: Move)

    /** One after the other, in place of what is still being said. */
    fun say(lines: List<Line>)

    /** Null stops the music. */
    fun beat(beatsPerMinute: Int?)
}

/** What happens each second. Everything else about the workout is around this. */
internal class WorkoutSession(
    private val moves: List<Move>,
    private val sound: WorkoutSound,
    private val isPaid: (Move) -> Boolean,
    private val onDone: (Move) -> Unit,
) {
    var state by mutableStateOf(WorkoutState())
        private set

    private val move get() = moves[state.move]

    fun chooseAll(isAll: Boolean) = change { copy(isAll = isAll) }
    fun choosePace(pace: Pace) = change { copy(pace = pace) }

    fun chooseMove(index: Int) {
        change { copy(move = index) }
        sound.prepare(move)
        say(move.intro)
    }

    /** The coach shows the move first. The countdown waits for that. */
    fun begin() {
        change { copy(stage = Stage.Ready, count = 4, left = pace.seconds, isRunning = true) }
        sound.prepare(move)
        say(move.intro)
        music()
    }

    fun pauseOrPlay() {
        change { copy(isRunning = !isRunning) }
        say(CoachLines[if (state.isRunning) "back" else "pause"])
        music()
    }

    /** The app went out of sight. The kid presses play when they are back. */
    fun leave() {
        if (state.stage != Stage.Ready && state.stage != Stage.Go) return
        change { copy(isRunning = false) }
        music()
    }

    fun skip() = finish(isWhole = false)

    /** After the water. */
    fun next() {
        change { copy(move = move + 1) }
        begin()
    }

    fun repeatLast() = say(state.caption ?: move.intro)

    /** Back to the first page, to pick one move. */
    fun toStart(index: Int) {
        change { copy(stage = Stage.Start, isAll = false, move = index, caption = null) }
        sound.say(emptyList())
        sound.prepare(move)
    }

    fun tick() {
        if (!state.isRunning) return
        when (state.stage) {
            Stage.Ready -> countDown()
            Stage.Go -> second()
            Stage.Water -> if (state.left > 1 || sound.isTalking) change { copy(left = maxOf(1, left - 1)) } else next()
            Stage.Start, Stage.Done, Stage.Trophy -> Unit
        }
    }

    private fun countDown() {
        if (state.count > 3 && sound.isTalking) return
        if (state.count > 0) {
            change { copy(count = count - 1) }
            sound.say(listOf(CoachLines[if (state.count > 0) "c${state.count}" else "go"]))
        } else {
            change { copy(stage = Stage.Go) }
            move.cueAt(state.left, state.left)?.let(::say)
            music()
        }
    }

    private fun second() {
        if (state.left <= 1) return finish(isWhole = true)
        change { copy(left = left - 1) }
        val cue = move.cueAt(state.left, state.pace.seconds)
        when {
            cue != null -> say(cue)
            state.left <= 2 -> sound.say(listOf(CoachLines["f${state.left}"]))
        }
    }

    private fun finish(isWhole: Boolean) {
        val done = move
        val pays = !isPaid(done)
        val isLast = state.move == moves.lastIndex
        val stage = if (!state.isAll) Stage.Done else if (isLast) Stage.Trophy else Stage.Water
        change { copy(stage = stage, left = BREAK_SECONDS, isRunning = true, caption = null) }
        sound.say(
            buildList {
                if (isWhole) add(done.cheer)
                when (stage) {
                    Stage.Done -> if (pays) add(CoachLines["pay"])
                    Stage.Trophy -> add(CoachLines["trophy"])
                    else -> {
                        add(CoachLines["water"])
                        add(CoachLines.next(done.index))
                    }
                }
            },
        )
        music()
        onDone(done)
    }

    private fun say(line: Line) {
        if (line.text != null) change { copy(caption = line) }
        sound.say(listOf(line))
    }

    fun music() = sound.beat(move.beatsPerMinute.takeIf { state.stage == Stage.Go && state.isRunning })

    private fun change(edit: WorkoutState.() -> WorkoutState) {
        state = state.edit()
    }

    companion object {
        const val BREAK_SECONDS = 10
    }
}
