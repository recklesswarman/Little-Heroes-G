package com.littleheroes.core.data

import com.littleheroes.core.contract.WebData
import kotlinx.coroutines.flow.Flow
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonPrimitive
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/** How hard a kid's games are. A parent sets it. */
enum class GameLevel { Easy, Medium, Hard }

/** Why games are closed right now. Dance, stories and exercise stay open. */
enum class PlayLock { Paused, NoTimeToday, NoMinutesLeft, Bedtime }

/** All games together pay this many coins a day. Afterwards kids can play on for fun. */
val gameCoinsADay: Int by lazy { WebData.load("game_coins_a_day").jsonPrimitive.int }

/** What one kid may play today, as the web app's screen time rules say (src/state/store.js). */
data class PlayStatus(
    val level: GameLevel = GameLevel.Medium,
    /** The pet that gets the sparks. Null for a kid without one. */
    val petId: String? = null,
    /** The three best scores of each big game, best first. */
    val bestScores: Map<String, List<Int>> = emptyMap(),
    /** Coins from games on [coinsDay]. */
    val coinsEarned: Int = 0,
    val coinsDay: LocalDate? = null,
    val paused: Boolean = false,
    val minutesADay: Int = 60,
    /** Minutes played on [usedDay]. */
    val minutesUsed: Int = 0,
    val usedDay: LocalDate? = null,
    /** Minutes the kid has saved up. Null when nobody counts them. */
    val minutesSaved: Int? = null,
    /** The parent's own words for the lock screen, if they wrote any. */
    val lockMessage: String? = null,
    val bedtime: Bedtime = defaultBedtime,
    /** The household's time zone. */
    val zone: ZoneId = defaultZone,
) {
    fun gameCoinsToday(now: Instant): Int = if (coinsDay == day(now)) coinsEarned else 0

    fun minutesLeft(now: Instant): Int {
        val today = minutesADay - if (usedDay == day(now)) minutesUsed else 0
        return minOf(today, minutesSaved ?: today).coerceAtLeast(0)
    }

    /** Null when every game is open. The order is the web's. */
    fun lockAt(now: Instant): PlayLock? = when {
        paused -> PlayLock.Paused
        usedDay == day(now) && minutesUsed >= minutesADay || minutesADay <= 0 -> PlayLock.NoTimeToday
        minutesSaved != null && minutesSaved <= 0 -> PlayLock.NoMinutesLeft
        bedtime.isAt(now, zone) -> PlayLock.Bedtime
        else -> null
    }

    private fun day(now: Instant) = now.atZone(zone).toLocalDate()
}

/** True from the start minute up to, but not including, the end minute (shared/ledger/bedtime.js). */
fun Bedtime.isAt(now: Instant, zone: ZoneId): Boolean {
    if (!enabled) return false
    val time = now.atZone(zone).toLocalTime()
    return if (start < end) time >= start && time < end else time >= start || time < end
}

/** What really arrived in the wallet, after every limit. */
data class Earned(
    val coins: Int = 0,
    val sparks: Int = 0,
    val petXp: Int = 0,
    val heroXp: Int = 0,
    /** Gold points that wait for a parent's yes. */
    val pointsWaiting: Int = 0,
    /** The same dance still waits for a parent, so this one pays nothing. */
    val waitsForParent: Boolean = false,
)

/** One finished round of a big arcade game. */
data class BigRound(
    /** The web's name, such as `starlight_runner`. */
    val game: String,
    /** Made once per round and kept when trying again, so it can't pay twice. */
    val roundId: String,
    val score: Int,
    val level: GameLevel,
    val cleared: Boolean,
)

/**
 * Games and dances. Only the server pays. Every `finish` is safe to try again with the same
 * round, also when an earlier try did reach the server.
 */
interface PlayRepository {
    fun status(heroId: String): Flow<PlayStatus>

    /** Pays the round, then keeps its score. */
    suspend fun finishBigGame(heroId: String, petId: String?, round: BigRound): Earned

    /** [game] is the web's name, such as `memory_match`. */
    suspend fun finishQuickGame(heroId: String, petId: String?, game: String, roundId: String, coins: Int, petXp: Int): Earned

    /** [dance] is the web's routine, such as `morning_wake_up`. */
    suspend fun finishDance(heroId: String, petId: String?, dance: String, title: String, roundId: String): Earned

    /** A whole minute of a big game went by. Quick games and dances don't count. */
    suspend fun usePlayMinute(heroId: String)
}
