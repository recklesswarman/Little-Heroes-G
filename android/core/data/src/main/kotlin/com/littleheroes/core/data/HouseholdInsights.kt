package com.littleheroes.core.data

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flow
import java.time.DateTimeException
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** `LOG_LIMIT` in src/services/domainSyncService.js. */
private const val RECORDS = 200L

internal class HouseholdInsights(
    private val documents: Documents,
    account: StateFlow<Account>,
    family: FamilyRepository,
    now: () -> Instant,
    scope: CoroutineScope,
    stopTimeoutMillis: Long,
) : InsightsRepository {
    private val days = flow {
        while (true) {
            emit(now().atZone(ZoneId.systemDefault()).toLocalDate())
            delay(60_000)
        }
    }.distinctUntilChanged()

    override val records = account.sharedLive(scope, stopTimeoutMillis) { home ->
        val path = "households/${home.householdCode}"
        combine(
            documents.watchAll("$path/heroes").list { it },
            family.kids,
            family.wallets,
            documents.watchAll("$path/task_logs", orderBy = "completedAt" to true, limit = RECORDS).list { it },
            days,
        ) { heroes, kids, wallets, logs, today ->
            val profiles = heroes.associateBy { it.id }
            val numbers = kids.map { kid ->
                val hero = profiles[kid.id]
                val screen = (hero ?: Doc(kid.id, emptyMap())).toScreenTime(webDate(now()))
                KidNumbers(
                    kid = kid,
                    points = wallets[kid.id]?.goldPoints ?: 0,
                    coins = wallets[kid.id]?.coins ?: 0,
                    streak = (hero?.fields?.number("streak") ?: 0).coerceIn(0, 100_000).toInt(),
                    usedToday = screen.usedToday,
                    dayLimit = screen.rules.dayLimit,
                    minutesPerPoint = screen.rules.minutesPerPoint,
                )
            }
            Records(numbers, logs.mapNotNull { it.toTaskRecord() }, today)
        }
    }
}

private val usDate = DateTimeFormatter.ofPattern("M/d/yyyy")

/** Null for a record that says no day: it can't be counted on any. */
private fun Doc.toTaskRecord(): TaskRecord? {
    val at = fields.time("completedAt") ?: fields.time("timestamp")
    val day = at?.atZone(ZoneId.systemDefault())?.toLocalDate() ?: try {
        fields.text("dateString")?.let { LocalDate.parse(it, usDate) }
    } catch (_: DateTimeException) {
        null
    } ?: return null
    return TaskRecord(
        id = id,
        kidId = fields.text("heroId").orEmpty(),
        title = fields.text("taskTitle") ?: fields.text("title") ?: fields.text("taskId") ?: "Task",
        at = at,
        day = day,
        status = when (fields.text("status")) {
            "approved", "completed" -> TaskStatus.Done
            "rejected" -> TaskStatus.Refused
            else -> TaskStatus.Waiting
        },
        points = fields.number("pointsAwarded") ?: 0,
    )
}
