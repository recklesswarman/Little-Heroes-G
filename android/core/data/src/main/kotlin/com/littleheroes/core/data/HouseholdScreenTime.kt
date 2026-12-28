package com.littleheroes.core.data

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Instant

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

    override suspend fun addMinutes(kid: Kid, minutes: Int): Boolean = change(kid) { hero ->
        val saved = hero.number("screenTimeMinutes") ?: DEFAULT_BANK
        val delta = minutes.toLong().coerceAtLeast(-saved.coerceAtLeast(0))
        // Added to whatever the server has, so that minutes a kid plays meanwhile still count.
        mapOf("screenTimeMinutes" to if (hero["screenTimeMinutes"] is Number) Plus(delta) else saved + delta)
    }

    override suspend fun setPaused(kid: Kid, paused: Boolean): Boolean = change(kid) {
        stamped("isScreenTimePaused" to paused)
    }

    override suspend fun setRules(kid: Kid, rules: ScreenRules): Boolean {
        require(rules.dayLimit in 0..screenDayLimits.last() && rules.minutesPerPoint in screenMinuteRates)
        val message = rules.message.trim().take(ScreenRules.MESSAGE_LENGTH).ifEmpty { WEB_LOCK_MESSAGE }
        return change(kid) {
            stamped(
                "dailyMaxScreenTime" to rules.dayLimit,
                "screenTimeRate" to rules.minutesPerPoint,
                "screenTimeLockMessage" to message,
            )
        }
    }

    private fun stamped(vararg fields: Pair<String, Any>): Fields =
        fields.toMap() + fields.associate { "profileFieldStamps.${it.first}" to now().toEpochMilli() }

    private suspend fun change(kid: Kid, fields: (Fields) -> Fields): Boolean {
        val code = account.ready().householdCode
        return session.withParent(WaitingTask(ParentTask.ChangeScreenTime, kid.name)) {
            val path = "households/$code/heroes/${kid.id}"
            val hero = heroErrors { documents.get(path) } ?: throw HeroException(Reason.NoLongerThere)
            // Sent from the app's own scope: without a connection it stays queued after the page closes.
            val sending = scope.async {
                try {
                    heroErrors { documents.update(path, fields(hero)) }
                    null
                } catch (e: HeroException) {
                    e
                }
            }
            val answer = withTimeoutOrNull(SEND_WAIT_MS) { listOf(sending.await()) }
            answer?.first()?.let { throw it }
            answer != null
        }
    }

    private companion object {
        const val SEND_WAIT_MS = 5_000L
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
