package com.littleheroes.core.data

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapNotNull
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

    override val skills = account.sharedLive(scope, stopTimeoutMillis) { home ->
        documents.watchHousehold("households/${home.householdCode}", PROGRESS)
            // The household always exists on the server, so nothing there means it hasn't loaded.
            .mapNotNull { seen -> seen.value }
            .map { household ->
                household[PROGRESS].asFields().orEmpty().mapValues { (_, progress) ->
                    progress.asFields()?.get("skills").asFields().orEmpty().mapValues { (_, saved) -> saved.asFields().toSkill() }
                }
            }
    }

    override val records = account.sharedLive(scope, stopTimeoutMillis) { home ->
        val path = "households/${home.householdCode}"
        val changes = documents.watchAll("$path/ledger_transactions", orderBy = "createdAt" to true, limit = RECORDS)
            .list { docs -> docs.mapNotNull { it.toWalletChange() } }
        val both = documents.watchAll("$path/task_logs", orderBy = "completedAt" to true, limit = RECORDS).list { it }
            .combine(changes) { logs, wallet -> logs to wallet }
        val minutes = documents.watch("$path/ledger_config/screenMinutes").map { seen -> seen.value.toMinutesRecords() }
        val history = documents.watchHousehold(path, HISTORY).map { seen -> seen.value?.get(HISTORY) as? List<*> }
        combine(
            documents.watchAll("$path/heroes").list { it },
            family.kids,
            family.wallets,
            combine(both, history, minutes, ::Triple),
            days,
        ) { heroes, kids, wallets, (lists, lines, played), today ->
            val (logs, changed) = lists
            val profiles = heroes.associateBy { it.id }
            val numbers = kids.map { kid ->
                val hero = profiles[kid.id]
                val record = played[kid.id]
                val screen = (hero ?: Doc(kid.id, emptyMap())).toScreenTime(webDate(now()))
                KidNumbers(
                    kid = kid,
                    points = wallets[kid.id]?.goldPoints ?: 0,
                    coins = wallets[kid.id]?.coins ?: 0,
                    streak = (hero?.fields?.number("streak") ?: 0).coerceIn(0, 100_000).toInt(),
                    // Either can be ahead: the tablet sends them apart.
                    usedToday = maxOf(screen.usedToday, record?.byDay?.get(today) ?: 0),
                    dayLimit = screen.rules.dayLimit,
                    minutesPerPoint = screen.rules.minutesPerPoint,
                    minutesSince = record?.since,
                    minutesByDay = record?.byDay.orEmpty(),
                )
            }
            val notes = lines.orEmpty().mapNotNull { it.asFields()?.toNote() }
            Records(numbers, logs.mapNotNull { it.toTaskRecord() }, today, changed, notes)
        }
    }
}

private const val PROGRESS = "gameProgress"
private const val HISTORY = "taskLedgerLogs"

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

private fun Doc.toWalletChange(): WalletChange? {
    val kind = when (fields.text("type")) {
        "EARN_ACTIVITY" -> ChangeKind.Earned
        "APPROVE_TASK_POINTS" -> ChangeKind.Approved
        "REJECT_TASK_CLAWBACK" -> ChangeKind.TakenBack
        "REWARD_APPROVE_CAPTURE" -> ChangeKind.Traded
        "REWARD_REJECT_VOID" -> ChangeKind.TradeRefused
        "SHOP_PURCHASE" -> ChangeKind.Bought
        "PARENT_ADJUSTMENT" -> ChangeKind.ByParent
        // A held reward waits in the Inbox, and balances brought over are not happenings.
        "REWARD_REQUEST_HOLD", "OPENING_BALANCE", "BACKFILL", "BACKFILL_LEGACY_AWARD", null -> return null
        else -> ChangeKind.Other
    }
    val at = fields.time("createdAt") ?: return null
    val delta = fields["delta"].asFields().orEmpty()
    val refs = fields["refs"].asFields().orEmpty()
    val points = delta.number("GOLD_POINTS") ?: 0
    // Traded points leave the hold, not the balance.
    val held = fields["heldDelta"].asFields()?.number("GOLD_POINTS") ?: 0
    return WalletChange(
        id = id,
        kidId = fields.text("heroId") ?: return null,
        at = at,
        day = at.atZone(ZoneId.systemDefault()).toLocalDate(),
        kind = kind,
        coins = delta.number("HABIT_TOKENS") ?: 0,
        points = if (kind == ChangeKind.Traded && points == 0L) held else points,
        itemId = refs.text("itemId"),
        taskId = refs.text("activityId"),
    )
}

/** The web's IDs for these lines are the moment they were written. A line without one can't be dated. */
private fun Fields.toNote(): ParentNote? {
    val written = number("id")?.takeIf { it > 1_000_000_000_000 } ?: return null
    val at = Instant.ofEpochMilli(written)
    return ParentNote(
        kidName = text("kid").orEmpty(),
        action = text("action") ?: return null,
        detail = text("payout").orEmpty(),
        at = at,
        day = at.atZone(ZoneId.systemDefault()).toLocalDate(),
    )
}
