package com.littleheroes.core.data

import kotlinx.coroutines.flow.Flow

/** A chore is on the list for a set time; a habit can be done any time of day. */
enum class ChoreKind(val key: String) { Chore("task"), Habit("habit") }

data class ParentChore(
    val kind: ChoreKind,
    val id: String,
    val title: String,
    val icon: String,
    /** Words such as "Morning" or "3 to 6 PM". */
    val timeWindow: String,
    val description: String,
    val schoolDaysOnly: Boolean,
    /** Empty for every kid. */
    val heroIds: Set<String>,
    val coins: Long,
    /** Paid after a parent approves. */
    val points: Long,
)

enum class Reminder(val key: String) { Floss("floss"), Mouthwash("mouthwash") }

/** The family's brushing and timer settings. */
data class Routines(
    val battleSeconds: Int,
    /** "low", "medium" or "high". */
    val cameraSensitivity: String,
    /** "standard", "extended" or "off". */
    val timers: String,
    /** What each kid is reminded of today, by kid ID. */
    val reminders: Map<String, Set<Reminder>>,
)

/** Chores, habits and brushing settings. Every change needs the server's parent session. */
interface ChoresRepository {
    /** In the family's own order, chores first. */
    val chores: Flow<List<ParentChore>>
    val routines: Flow<Routines>

    /** Adds it when no chore of its kind has its ID, so trying again never adds it twice. */
    suspend fun save(chore: ParentChore)

    /** It stops paying, and requests waiting for it are turned down. */
    suspend fun remove(chore: ParentChore)

    suspend fun setBattleSeconds(seconds: Int)
    suspend fun setCameraSensitivity(level: String)
    suspend fun setTimers(mode: String)
    suspend fun setReminder(kid: Kid, reminder: Reminder, on: Boolean)
}
