package com.littleheroes.core.data

import kotlinx.coroutines.flow.Flow
import java.time.Instant
import java.time.LocalDate

/** What is kept about one kid besides the wallet. */
data class KidNumbers(
    val kid: Kid,
    val points: Long,
    val coins: Long,
    val streak: Int,
    /** Minutes played today. Earlier days aren't kept. */
    val usedToday: Int,
    val dayLimit: Int,
    val minutesPerPoint: Int,
)

enum class TaskStatus { Done, Waiting, Refused }

/** One finished task or habit, from the household's records. */
data class TaskRecord(
    val id: String,
    /** Empty when the record doesn't say whose it is. */
    val kidId: String,
    val title: String,
    val at: Instant?,
    /** On this device's calendar, as the web counts it. */
    val day: LocalDate,
    val status: TaskStatus,
    val points: Long,
)

data class Records(val kids: List<KidNumbers>, val tasks: List<TaskRecord>, val today: LocalDate)

interface InsightsRepository {
    /** The newest records, as many as the web keeps. */
    val records: Flow<Records>
}
