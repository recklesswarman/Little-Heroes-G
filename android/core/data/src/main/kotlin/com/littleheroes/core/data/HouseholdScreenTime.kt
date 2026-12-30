package com.littleheroes.core.data

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flow
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * The screen time fields of each kid's profile. The web writes the profile itself (see
 * `updateScreenTimeSettings` in src/state/store.js), so this does too, with the same time stamps.
 */
internal class HouseholdScreenTime(
    private val documents: Documents,
    private val account: StateFlow<Account>,
    private val session: ParentSession,
    private val now: () -> Instant,
    private val scope: CoroutineScope,
    stopTimeoutMillis: Long,
) : ScreenTimeRepository {
    override val kids = account.sharedLive(scope, stopTimeoutMillis) { home ->
        // Minutes used belong to one day, so the page has to notice midnight.
        val today = flow {
            while (true) {
                emit(webDate(now()))
                delay(60_000)
            }
        }.distinctUntilChanged()
        combine(documents.watchAll("households/${home.householdCode}/heroes").list { it }, today) { docs, day ->
            docs.map { it.toScreenTime(day) }
        }
    }

    override suspend fun addMinutes(kid: Kid, minutes: Int) = change(kid) { hero ->
        val saved = (hero.number("screenTimeMinutes") ?: DEFAULT_BANK).coerceAtLeast(0)
        val delta = minutes.toLong().coerceAtLeast(-saved)
        Logged(
            // Added to whatever the server has, so that minutes a kid plays meanwhile still count.
            mapOf("screenTimeMinutes" to if (hero["screenTimeMinutes"] is Number) Plus(delta) else saved + delta),
            if (minutes >= 0) "Parent granted +${minutes}m screen time bonus for ${kid.name}"
            else "Parent deducted ${-minutes}m screen time for ${kid.name}",
            "New balance: ${saved + delta} minutes",
        )
    }

    override suspend fun setPaused(kid: Kid, paused: Boolean) = change(kid) {
        Logged(
            stamped("isScreenTimePaused" to paused),
            "Parent ${if (paused) "PAUSED / LOCKED" else "RESUMED"} screen time for ${kid.name}",
            "Active lock status: $paused",
        )
    }

    override suspend fun setRules(kid: Kid, rules: ScreenRules) {
        require(rules.dayLimit in 0..screenDayLimits.last() && rules.minutesPerPoint in screenMinuteRates)
        val message = rules.message.trim().take(ScreenRules.MESSAGE_LENGTH).ifEmpty { WEB_LOCK_MESSAGE }
        change(kid) {
            Logged(
                stamped(
                    "dailyMaxScreenTime" to rules.dayLimit,
                    "screenTimeRate" to rules.minutesPerPoint,
                    "screenTimeLockMessage" to message,
                ),
                "Parent updated Screen Time governance rules",
                "Rate: ${rules.minutesPerPoint}m/pt, Cap: ${rules.dayLimit}m",
            )
        }
    }

    private fun stamped(vararg fields: Pair<String, Any>): Fields =
        fields.toMap() + fields.associate { "profileFieldStamps.${it.first}" to now().toEpochMilli() }

    /** A change to the kid's profile, and the line it leaves in the parents' history. */
    private class Logged(val fields: Fields, val action: String, val payout: String)

    /** Both are written together, or neither: the history is what `logAction` in src/state/store.js keeps. */
    private suspend fun change(kid: Kid, make: (Fields) -> Logged) {
        val code = account.ready().householdCode
        session.withParent(WaitingTask(ParentTask.ChangeScreenTime, kid.name)) {
            val home = "households/$code"
            heroErrors {
                documents.change(listOf("$home/heroes/${kid.id}", home)) { (hero, household) ->
                    val logged = make(hero)
                    val at = now()
                    val entry = mapOf(
                        "id" to at.toEpochMilli(),
                        "kid" to kid.name,
                        "action" to logged.action,
                        "payout" to logged.payout,
                        "time" to clock.format(at.atZone(ZoneId.systemDefault())),
                        "status" to "Recorded",
                    )
                    listOf(logged.fields, mapOf(LOG to (listOf(entry) + household.log()).take(LOG_LIMIT)))
                }
            }
        }
    }

    private fun Fields.log(): List<Any?> {
        val top = this[LOG] as? List<*>
        // The web also keeps it inside its snapshot, and an empty top list doesn't count.
        return (top?.takeIf { it.isNotEmpty() } ?: this[SNAPSHOT].asFields()?.get(LOG) as? List<*>).orEmpty()
    }

    private val clock = DateTimeFormatter.ofPattern("hh:mm a", Locale.US)

    private companion object {
        const val LOG = "taskLedgerLogs"

        /** What the web's sync keeps (firestoreSyncService.js). */
        const val LOG_LIMIT = 200
    }
}

/** DEFAULT_SCREEN_TIME_LOCK_MESSAGE in src/state/store.js, which stands for "no message of my own". */
internal const val WEB_LOCK_MESSAGE = "Rex says: Great job today! Time to play outside or get cozy for bedtime! 🦖🌙"

internal fun Doc.toScreenTime(today: String): KidScreenTime {
    val used = if (fields.text("screenTimeUsageDate") == today) fields.number("screenTimeUsedToday") ?: 0 else 0
    return KidScreenTime(
        kid = toKid(),
        savedMinutes = (fields.number("screenTimeMinutes") ?: DEFAULT_BANK).coerceIn(0, Int.MAX_VALUE.toLong()).toInt(),
        usedToday = used.coerceIn(0, Int.MAX_VALUE.toLong()).toInt(),
        paused = fields["isScreenTimePaused"] == true,
        rules = ScreenRules(
            dayLimit = (fields.number("dailyMaxScreenTime") ?: DEFAULT_DAY_LIMIT).coerceIn(0, 100_000).toInt(),
            minutesPerPoint = (fields.number("screenTimeRate") ?: 2).coerceIn(1, 100).toInt(),
            message = fields.text("screenTimeLockMessage")?.takeIf { it != WEB_LOCK_MESSAGE }.orEmpty(),
        ),
    )
}
