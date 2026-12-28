package com.littleheroes.core.data

import kotlinx.coroutines.flow.Flow

/** The daily limits a parent can pick, in minutes, as on the web. 0 means no screen time. */
val screenDayLimits = listOf(0, 15, 30, 45, 60, 90, 120, 240)

/** How many minutes a point can be worth, as on the web. */
val screenMinuteRates = listOf(1, 2, 3, 5)

/** What a parent decides about one kid's games. */
data class ScreenRules(
    val dayLimit: Int,
    val minutesPerPoint: Int,
    /** What the kid reads when games close. Empty for the app's own words. */
    val message: String,
) {
    companion object {
        const val MESSAGE_LENGTH = 160
    }
}

data class KidScreenTime(
    val kid: Kid,
    /** Minutes saved up, over any number of days. */
    val savedMinutes: Int,
    val usedToday: Int,
    val paused: Boolean,
    val rules: ScreenRules,
) {
    /** What is left to play today: never more than the day's limit allows. */
    val canPlay: Int get() = minOf(savedMinutes, rules.dayLimit - usedToday).coerceAtLeast(0)
}

/**
 * Each kid's play time. Changes need the parent's PIN, show at once, and return true when the
 * server has them or false while they are still waiting on this device for a connection.
 */
interface ScreenTimeRepository {
    val kids: Flow<List<KidScreenTime>>

    /** [minutes] may be negative. The saved minutes never go below 0. */
    suspend fun addMinutes(kid: Kid, minutes: Int): Boolean
    suspend fun setPaused(kid: Kid, paused: Boolean): Boolean
    suspend fun setRules(kid: Kid, rules: ScreenRules): Boolean
}
