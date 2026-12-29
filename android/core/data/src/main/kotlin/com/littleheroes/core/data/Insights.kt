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
    /** Minutes played today. */
    val usedToday: Int,
    val dayLimit: Int,
    val minutesPerPoint: Int,
    /** The first day whose minutes were kept, or null when none are yet. */
    val minutesSince: LocalDate? = null,
    val minutesByDay: Map<LocalDate, Int> = emptyMap(),
) {
    /** Minutes played on an earlier [day], or null when there is no record of that day. */
    fun usedOn(day: LocalDate): Int? = if (minutesSince == null || day < minutesSince) null else minutesByDay[day] ?: 0
}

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

/** The server's kinds of wallet change that a parent can read. Opening balances aren't happenings. */
enum class ChangeKind { Earned, Approved, TakenBack, Traded, TradeRefused, Bought, ByParent, Other }

/** One entry of the server's wallet records. */
data class WalletChange(
    val id: String,
    val kidId: String,
    val at: Instant,
    val day: LocalDate,
    val kind: ChangeKind,
    val coins: Long,
    val points: Long,
    /** The reward or shop item it was about. */
    val itemId: String? = null,
    /** The task it was about. */
    val taskId: String? = null,
)

/** A line of the parents' history (`taskLedgerLogs`), such as a change to screen time. */
data class ParentNote(val kidName: String, val action: String, val detail: String, val at: Instant, val day: LocalDate)

data class Records(
    val kids: List<KidNumbers>,
    val tasks: List<TaskRecord>,
    val today: LocalDate,
    val changes: List<WalletChange> = emptyList(),
    val notes: List<ParentNote> = emptyList(),
)

interface InsightsRepository {
    /** The newest records, as many as the web keeps. */
    val records: Flow<Records>

    /** By kid ID, then by the standard's code, such as `RF.K.1.d`. */
    val skills: Flow<Map<String, Map<String, Skill>>>
}
