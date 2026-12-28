package com.littleheroes.core.data

import kotlinx.coroutines.flow.Flow

/** One kid's last seven days, as the Sunday report counts them. */
data class KidWeek(
    val kid: Kid,
    val chores: Int,
    val activeDays: Int,
    val reading: Int,
    val brushing: Int,
    val workouts: Int,
    val points: Long,
    val choresWaiting: Int,
    val rewardsWaiting: List<String>,
)

interface WeeklyReportRepository {
    val weeks: Flow<List<KidWeek>>

    /** Sends the report to the parents' phones now. Asks for the PIN when needed. */
    suspend fun send()
}
