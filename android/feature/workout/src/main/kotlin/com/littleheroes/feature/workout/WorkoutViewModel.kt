package com.littleheroes.feature.workout

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.Activity
import com.littleheroes.core.data.DINO_WORKOUT
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.KidServices
import com.littleheroes.core.data.Recorded
import com.littleheroes.core.data.WorkoutDay
import kotlinx.coroutines.launch

/** What came of the moves since the kid pressed Start. */
internal data class Earned(
    val coins: Long = 0,
    val sparks: Long = 0,
    val petXp: Long = 0,
    /** Not answered yet. */
    val open: Int = 0,
    /** Some are safe on this tablet and go out later. */
    val isWaiting: Boolean = false,
    val hasFailed: Boolean = false,
) {
    val isNothing get() = coins == 0L && sparks == 0L && petXp == 0L
}

internal class WorkoutViewModel(
    private val services: KidServices,
    val moves: List<Move>,
    val sound: WorkoutSound,
    private val onClose: () -> Unit = {},
) : ViewModel() {
    var day by mutableStateOf(WorkoutDay())
        private set
    var earned by mutableStateOf(Earned())
        private set
    private var hasPicked = false
    private var hasMoved = false

    val session = WorkoutSession(moves, sound, isPaid = { it.id in day.done }, onDone = ::done)

    init {
        viewModelScope.launch {
            services.workouts.today(moves.map { it.id }).collect {
                day = it
                if (!hasPicked && session.state.stage == Stage.Start) session.choosePace(Pace.forLevel(it.level))
            }
        }
    }

    fun choosePace(pace: Pace) {
        hasPicked = true
        session.choosePace(pace)
    }

    fun begin(start: WorkoutStart) {
        Pace.entries.find { it.seconds == start.seconds }?.let(::choosePace)
        val index = moves.indexOfFirst { it.id == start.moveId }
        session.toStart(maxOf(index, 0))
        session.chooseAll(index < 0)
        begin()
    }

    /** From the first page, or the same move again. */
    fun begin() {
        earned = Earned()
        hasMoved = false
        session.begin()
    }

    private fun done(move: Move) {
        val state = session.state
        val isPaid = move.id in day.done
        viewModelScope.launch {
            if (!hasMoved) {
                hasMoved = true
                try {
                    services.workouts.moved()
                } catch (_: HeroException) {
                    // The days in a row are a nicety. The coins below matter more.
                }
            }
            if (!isPaid) pay(move, state)
        }
    }

    private suspend fun pay(move: Move, state: WorkoutState) {
        earned = earned.copy(open = earned.open + 1)
        val answer = try {
            services.activities.record(
                Activity.play(
                    DINO_WORKOUT, move.id, move.name,
                    coins = state.pace.coins, sparks = state.pace.sparks, petXp = state.pace.petXp(move, isOneMove = !state.isAll),
                ),
            )
        } catch (_: HeroException) {
            null
        }
        val before = earned.copy(open = (earned.open - 1).coerceAtLeast(0))
        earned = when (answer) {
            is Recorded.Saved -> before.copy(coins = before.coins + answer.coins, sparks = before.sparks + answer.sparks, petXp = before.petXp + answer.petXp)
            Recorded.Waiting -> before.copy(isWaiting = true)
            null -> before.copy(hasFailed = true)
        }
    }

    override fun onCleared() = onClose()
}
