package com.littleheroes.core.data

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.mapNotNull
import java.time.Instant

@OptIn(ExperimentalCoroutinesApi::class)
internal class HouseholdChores(
    private val documents: Documents,
    private val account: StateFlow<Account>,
    private val ledger: Ledger,
    private val session: ParentSession,
    private val now: () -> Instant,
    scope: CoroutineScope,
    stopTimeoutMillis: Long,
) : ChoresRepository {
    override val chores = account.sharedLive(scope, stopTimeoutMillis) { home ->
        val path = "households/${home.householdCode}"
        documents.watchHousehold(path, MODE, HABITS, CHORES, SETTINGS).mapNotNull { it.value }.distinctUntilChanged()
            .flatMapLatest { household ->
                val settings = household[SETTINGS].asFields().orEmpty()
                val lists: Flow<Pair<List<Fields>, List<Fields>>> = if (household[MODE] == "subcollections") {
                    combine(list("$path/tasks"), list("$path/habits")) { chores, habits -> chores to habits }
                } else {
                    // Not moved yet: they can be read here, and the server refuses changes to them.
                    flow { emit(household[CHORES].entries() to household[HABITS].entries()) }
                }
                lists.mapNotNull { (chores, habits) ->
                    chores.mapNotNull { it.toChore(ChoreKind.Chore, settings) } + habits.mapNotNull { it.toChore(ChoreKind.Habit, settings) }
                }
            }
            .distinctUntilChanged()
    }

    private fun list(path: String): Flow<List<Fields>> = documents.watchAll(path).mapNotNull { seen ->
        // An empty list that only the cache knows of means "not loaded yet".
        if (seen.value.isEmpty() && seen.fromCache) null
        else seen.value.sortedBy { it.fields.number("_sortIndex") ?: Long.MAX_VALUE }.map { it.fields + ("id" to it.id) }
    }

    override val routines = account.sharedLive(scope, stopTimeoutMillis) { home ->
        documents.watchHousehold("households/${home.householdCode}", SETTINGS, ACKNOWLEDGED)
            .mapNotNull { seen -> seen.value?.let { routinesOf(it, webDate(now())) } }
            .distinctUntilChanged()
    }

    override suspend fun save(chore: ParentChore) = run(
        WaitingTask(ParentTask.ChangeChore, chore.title), "saveChore",
        "kind" to chore.kind.key, "id" to chore.id, "title" to chore.title, "icon" to chore.icon,
        "timeWindow" to chore.timeWindow, "desc" to chore.description, "schoolDaysOnly" to chore.schoolDaysOnly,
        "heroIds" to chore.heroIds.toList(), "coins" to chore.coins, "points" to chore.points,
    )

    override suspend fun remove(chore: ParentChore) =
        run(WaitingTask(ParentTask.RemoveChore, chore.title), "removeChore", "kind" to chore.kind.key, "id" to chore.id)

    override suspend fun setBattleSeconds(seconds: Int) = settings("patch" to mapOf("arBattleDuration" to seconds))

    override suspend fun setCameraSensitivity(level: String) = settings("patch" to mapOf("motionSensitivity" to level))

    override suspend fun setTimers(mode: String) = settings("patch" to mapOf("timerMode" to mode))

    override suspend fun setReminder(kid: Kid, reminder: Reminder, on: Boolean) = settings(
        "ops" to listOf(
            mapOf("map" to "hygieneReminderDates", "heroId" to kid.id, "type" to reminder.key, "date" to if (on) webDate(now()) else null),
        ),
    )

    private suspend fun settings(change: Pair<String, Any>) = run(WaitingTask(ParentTask.ChangeRoutines), "saveParentSettings", change)

    private suspend fun run(task: WaitingTask, action: String, vararg args: Pair<String, Any?>) {
        val code = account.ready().householdCode
        session.withParent(task) { ledger.run(code, action, *args) }
    }

    private companion object {
        const val MODE = "domainSyncMode"
        const val HABITS = "habitIslands"
        const val CHORES = "taskForest"
        const val SETTINGS = "parentSettings"
        const val ACKNOWLEDGED = "hygieneReminders"
    }
}

private fun Any?.entries() = (this as? List<*>).orEmpty().mapNotNull { it.asFields() }

/** The website shows the battle's own settings as the pay of the brushing habit. */
private const val BATTLE_HABIT = "toothbrush_adventure_battle"

private fun Fields.toChore(kind: ChoreKind, settings: Fields): ParentChore? {
    val id = text("id") ?: return null
    val isBattle = id == BATTLE_HABIT
    return ParentChore(
        kind = kind,
        id = id,
        title = text("title") ?: return null,
        icon = text("icon") ?: "checklist",
        timeWindow = text("timeWindow").orEmpty(),
        description = text("desc").orEmpty(),
        schoolDaysOnly = this["schoolDaysOnly"] == true,
        heroIds = (this["heroIds"] as? List<*>).orEmpty().filterIsInstance<String>().toSet(),
        coins = settings.number("toothbrushBattleTokens").takeIf { isBattle } ?: number("coins") ?: 0,
        points = settings.number("toothbrushBattlePoints").takeIf { isBattle } ?: number("points") ?: 0,
    )
}

/** A reminder is on for the day it was set for. An old one in the other place doesn't count over a newer choice. */
internal fun routinesOf(household: Fields, today: String): Routines {
    val settings = household["parentSettings"].asFields().orEmpty()
    val chosen = settings["hygieneReminderDates"].asFields().orEmpty()
    val older = household["hygieneReminders"].asFields().orEmpty()
    val reminders = (chosen.keys + older.keys).associateWith { kid ->
        val mine = chosen[kid].asFields()
        val before = older[kid].asFields()
        Reminder.entries.filterTo(mutableSetOf()) { reminder ->
            val day = if (mine != null && reminder.key in mine) mine.text(reminder.key) else before?.text("${reminder.key}Date")
            day == today
        }.toSet()
    }
    return Routines(
        battleSeconds = settings.number("arBattleDuration")?.toInt()?.takeIf { it in 30..600 } ?: 120,
        cameraSensitivity = settings.text("motionSensitivity") ?: "medium",
        timers = settings.text("timerMode") ?: "standard",
        reminders = reminders,
    )
}
