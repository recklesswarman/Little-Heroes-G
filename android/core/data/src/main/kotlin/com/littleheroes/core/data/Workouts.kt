package com.littleheroes.core.data

import com.littleheroes.core.contract.LedgerIds
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/** The activity type of a Dino Workout move, for [Activity.play]. */
const val DINO_WORKOUT = "dino_workout"

data class WorkoutDay(
    /** Moves that were paid today, or that wait on this tablet to be sent. They pay again tomorrow. */
    val done: Set<String> = emptySet(),
    /** Days of moving in a row, up to today or yesterday. */
    val daysInARow: Int = 0,
    /** The parent's learning level for this kid: easy, medium or hard. It picks how long a move lasts. */
    val level: String? = null,
)

/** Dino Workout of the kid who is playing. Coins go through [ActivityRepository]. */
interface WorkoutRepository {
    /** [moves] are the IDs to look for. */
    fun today(moves: List<String>): Flow<WorkoutDay>

    /** The kid moved today: one more day in a row, and a happy pet. Call it once for each workout. */
    suspend fun moved()
}

@OptIn(ExperimentalCoroutinesApi::class)
internal class HouseholdWorkouts(private val home: KidHome, private val activities: ActivityRepository) : WorkoutRepository {
    /** The family's day, as the server counts it. It moves on at midnight. */
    private val day: Flow<LocalDate> = home.clock.flatMapLatest { clock ->
        flow {
            while (true) {
                emit(home.now().atZone(clock.zone).toLocalDate())
                delay(DAY_CHECK_MS)
            }
        }
    }.distinctUntilChanged()

    override fun today(moves: List<String>): Flow<WorkoutDay> = combine(paid(moves), waiting(), home.hero) { paid, waiting, hero ->
        WorkoutDay(paid + waiting, daysInARow(hero, home.now()), hero.text("gameDifficulty"))
    }.distinctUntilChanged()

    /** The server writes one receipt for each move, kid and day. */
    private fun paid(moves: List<String>): Flow<Set<String>> = day.flatMapLatest { today ->
        home.forPlayer { path, kid ->
            combine(moves.map { move ->
                val receipt = LedgerIds.activityTxnId(kid, DINO_WORKOUT, move, today.toString())
                home.documents.watch("$path/ledger_transactions/$receipt", "type").map { seen -> move.takeIf { seen.value != null } }
            }) { it.filterNotNull().toSet() }
        }
    }

    private fun waiting(): Flow<Set<String>> = home.forPlayer { _, kid ->
        activities.unsent.map { all ->
            all.filter { it.kidId == kid && it.type == DINO_WORKOUT && !it.failed }.map { it.id }.toSet()
        }
    }

    /** As recordWorkoutCompletion and boostPetJoy on the web. */
    override suspend fun moved() {
        val hero = home.hero.first()
        val now = home.now()
        val petId = hero.text("activePetId") ?: FIRST_PET
        val before = savedNeeds(hero["petSanctuary"], petId)
        val pet = before.copy(happy = 100, energy = maxOf(20, before.energy - 10))
        home.updateHero(
            buildMap {
                if (streak(hero)?.last != today(now)) put("workoutStreakData", streakAfter(hero, now))
                put("petSanctuary", withNeeds(hero["petSanctuary"], petId, pet, now))
                put("petStatsMap", hero["petStatsMap"].asFields().orEmpty().let { all ->
                    all + (petId to all[petId].asFields().orEmpty() + pet.toFields())
                })
            },
        )
    }

    private companion object {
        const val DAY_CHECK_MS = 30_000L
    }
}

/** Before a kid chose a pet, as on the web. */
private const val FIRST_PET = "1"

private class Streak(val days: Long, val last: LocalDate?, val stamps: List<Any?>)

private fun streak(hero: Fields): Streak? = hero["workoutStreakData"].asFields()?.let { saved ->
    Streak(
        days = saved.number("currentStreak") ?: 0,
        last = saved.text("lastDate")?.let { day -> runCatching { LocalDate.parse(day) }.getOrNull() },
        stamps = saved["stamps"] as? List<*> ?: emptyList<Any?>(),
    )
}

/** The web counts these days on the tablet's own clock. */
private fun today(now: Instant): LocalDate = now.atZone(ZoneId.systemDefault()).toLocalDate()

internal fun daysInARow(hero: Fields, now: Instant): Int {
    val streak = streak(hero) ?: return 0
    val isGoing = streak.last != null && streak.last >= today(now).minusDays(1)
    return if (isGoing) streak.days.coerceIn(0, Int.MAX_VALUE.toLong()).toInt() else 0
}

private fun streakAfter(hero: Fields, now: Instant): Fields {
    val before = streak(hero)
    val today = today(now)
    val weekday = today.dayOfWeek.value % 7 // Sunday is 0.
    return mapOf(
        "currentStreak" to if (before != null && before.last == today.minusDays(1)) before.days + 1 else 1L,
        "lastDate" to today.toString(),
        "stamps" to List(7) { it == weekday || before?.stamps?.getOrNull(it) == true },
    )
}
