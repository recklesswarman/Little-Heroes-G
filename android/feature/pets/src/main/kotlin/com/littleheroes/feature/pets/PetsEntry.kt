package com.littleheroes.feature.pets

import androidx.activity.compose.BackHandler
import androidx.compose.ui.res.stringResource
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidEntry
import com.littleheroes.core.kid.KidPage
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.feature.workout.WorkoutScreen
import com.littleheroes.feature.workout.WorkoutStart

/**
 * The pet sanctuary. The detail `dress`, `trips` or `moves` opens that part. `workout/trex_run/45`
 * does that move for 45 seconds, and `workout//45` all eight. The kid comes back to the moves.
 */
val petsEntry = KidEntry(ready = true, fullScreen = { workoutOf(it) != null }) { scope, detail ->
    val workout = workoutOf(detail)
    if (workout != null) {
        val close = { scope.nav.open(KidPlace(KidArea.Pets, "moves")) }
        BackHandler(onBack = close)
        WorkoutScreen(scope, workout, close)
    } else {
        val voice = LocalReadAloud.current
        KidPage(scope, stringResource(R.string.pets_title)) {
            PetsScreen(
                scope.services, scope.kid.id, voice::speak,
                startMoves = { move, seconds -> scope.nav.open(KidPlace(KidArea.Pets, "workout/${move.orEmpty()}/$seconds")) },
                opensAt = detail,
            )
        }
    }
}

private fun workoutOf(detail: String?): WorkoutStart? {
    val (area, move, seconds) = detail?.split('/')?.takeIf { it.size == 3 } ?: return null
    return if (area == "workout") seconds.toIntOrNull()?.let { WorkoutStart(move.ifEmpty { null }, it) } else null
}
