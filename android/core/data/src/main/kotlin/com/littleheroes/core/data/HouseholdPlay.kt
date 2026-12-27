package com.littleheroes.core.data

import com.littleheroes.core.contract.LedgerIds
import com.littleheroes.core.contract.WebData
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.filterNot
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonPrimitive
import java.time.DateTimeException
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

internal val defaultZone: ZoneId = ZoneId.of("America/New_York")

/** JavaScript's `Date.toDateString()`, which the web saves for the last day of play. */
private val webDay = DateTimeFormatter.ofPattern("EEE MMM dd yyyy", Locale.US)

@OptIn(ExperimentalCoroutinesApi::class)
internal class HouseholdPlay(
    private val documents: Documents,
    private val account: StateFlow<Account>,
    private val ledger: Ledger,
    private val now: () -> Instant,
) : PlayRepository {

    override fun status(heroId: String): Flow<PlayStatus> = account.map { (it as? Account.Ready)?.householdCode }.distinctUntilChanged().flatMapLatest { code ->
        if (code == null) return@flatMapLatest emptyFlow()
        val path = "households/$code"
        combine(
            documents.watch("$path/heroes/$heroId"),
            documents.watch("$path/wallets/$heroId", "activityCounts"),
            documents.watch("$path/ledger_config/household", "bedtime", "timeZone"),
        ) { hero, wallet, config -> Seen(hero.value?.let { playStatus(it, wallet.value, config.value) }, hero.fromCache) }
            // Without the kid's profile yet, a paused kid would look free to play.
            .filterNot { it.value == null && it.fromCache }
            .map { it.value ?: PlayStatus() }
    }.distinctUntilChanged()

    override suspend fun finishBigGame(heroId: String, petId: String?, round: BigRound): Earned {
        val home = home()
        val asked = askedForBigGame(round.score)
        val earned = earn(
            home, heroId, petId, "arcade", round.game, "arc_${round.roundId}", round.game,
            "requestedTokens" to asked.coins, "requestedSparks" to asked.sparks,
        )
        if (round.score > 0) keepScore("$home/heroes/$heroId", round)
        return earned
    }

    override suspend fun finishQuickGame(heroId: String, petId: String?, game: String, roundId: String, coins: Int, petXp: Int): Earned {
        val home = home()
        val earned = if (coins > 0) {
            earn(home, heroId, null, "dance_party", game, "quick_$roundId", game, "requestedTokens" to coins, "requestedXp" to 0)
        } else {
            Earned()
        }
        if (petId == null || petXp <= 0) return earned
        val training = try {
            earn(home, heroId, petId, "pet_training", petId, "ptrain_$roundId", petId, "requestedPetXp" to petXp)
        } catch (e: HeroException) {
            // The pet has trained enough for today. The coins are in.
            if (!e.isDailyLimit) throw e
            Earned()
        }
        return earned.copy(petXp = training.petXp)
    }

    override suspend fun finishDance(heroId: String, petId: String?, dance: String, title: String, roundId: String): Earned = try {
        val home = home()
        val earned = earn(home, heroId, petId, "movement_routine", dance, "mov_$roundId", title)
        if (petId != null && earned.coins > 0) cheerUp("$home/heroes/$heroId", petId)
        earned
    } catch (e: HeroException) {
        when {
            e.serverMessage.orEmpty().startsWith("activity already pending approval") -> Earned(waitsForParent = true)
            e.isDailyLimit -> Earned()
            else -> throw e
        }
    }

    /** Dancing makes the pet happy (MOVEMENT_ROUTINE_PET_JOY_BOOST and PET_ENERGY_BOOST on the web). */
    private suspend fun cheerUp(hero: String, petId: String) {
        try {
            heroErrors {
                documents.change(hero) { saved ->
                    val needs = savedNeeds(saved["petSanctuary"], petId).plus(happy = 25, energy = 20)
                    val stats = saved["petStatsMap"].asFields().orEmpty()
                    mapOf(
                        "petSanctuary" to withNeeds(saved["petSanctuary"], petId, needs, now()),
                        "petStatsMap" to stats + (petId to stats[petId].asFields().orEmpty() + needs.toFields()),
                    )
                }
            }
        } catch (_: HeroException) {
            // The dance is paid. A pet that is a little less happy is no reason to say it failed.
        }
    }

    private fun home() = "households/${account.ready().householdCode}"

    /** The transaction's ID comes from [cycle], so a second try with the same one pays nothing more. */
    private suspend fun earn(
        home: String,
        heroId: String,
        petId: String?,
        type: String,
        activity: String,
        cycle: String,
        title: String,
        vararg asked: Pair<String, Any>,
    ): Earned {
        val answer = ledger.run(
            home.substringAfter('/'), "recordActivity",
            "heroId" to heroId, "activityType" to type, "activityId" to activity, "cycleId" to cycle,
            "taskId" to activity, "title" to title, "petId" to petId, *asked,
        )
        val saved = answer["txnDoc"].asFields() ?: when {
            answer["alreadyPaidToday"] == true -> null
            // An earlier try reached the server, but its answer got lost on the way.
            answer["alreadyDone"] == true ->
                heroErrors { documents.get("$home/ledger_transactions/${LedgerIds.activityTxnId(heroId, type, activity, cycle)}") }
            else -> null
        }
        return saved.toEarned()
    }

    private suspend fun keepScore(hero: String, round: BigRound) {
        val at = now()
        heroErrors {
            documents.change(hero) { saved ->
                val history = (saved["arcadeSessionHistory"] as? List<*>).orEmpty()
                // A second try after a lost answer: the score is in already.
                if (history.any { it.asFields()?.text("roundId") == round.roundId }) return@change emptyMap()
                val all = saved["arcadeHighScores"].asFields().orEmpty()
                val best = (all.scores(round.game) + round.score).sortedDescending().take(3)
                mapOf(
                    "arcadeHighScores" to all + (round.game to best),
                    "arcadeSessionHistory" to (listOf(round.toHistory(at)) + history).take(50),
                )
            }
        }
    }

    override suspend fun usePlayMinute(heroId: String) {
        val home = home()
        val at = now()
        heroErrors {
            val zone = documents.get("$home/ledger_config/household").zone()
            val today = webDay.format(at.atZone(zone))
            documents.change("$home/heroes/$heroId") { saved ->
                val used = if (saved.text("screenTimeUsageDate") == today) saved.number("screenTimeUsedToday") ?: 0 else 0
                val minutes = saved.number("screenTimeMinutes")
                val stamps = saved["profileFieldStamps"].asFields().orEmpty() +
                    listOf("screenTimeUsedToday", "screenTimeUsageDate").associateWith { at.toEpochMilli() }
                buildMap {
                    put("screenTimeUsedToday", used + 1)
                    put("screenTimeUsageDate", today)
                    if (minutes != null) put("screenTimeMinutes", (minutes - 1).coerceAtLeast(0))
                    put("profileFieldStamps", stamps)
                }
            }
        }
    }
}

/** What the web asks for (recordArcadeResult in src/state/store.js): 5 to 15 coins and 5 to 10 sparks. */
internal fun askedForBigGame(score: Int) = Earned(
    coins = 5 + minOf(10, score.coerceAtLeast(0) / 50),
    sparks = 5 + minOf(5, score.coerceAtLeast(0) / 100),
)

private fun BigRound.toHistory(at: Instant): Fields = mapOf(
    "gameId" to game,
    "score" to score,
    "difficulty" to level.name.lowercase(Locale.US),
    "cleared" to cleared,
    "strongRound" to (cleared || score >= 100),
    "timestamp" to at.toEpochMilli(),
    "dateIso" to at.toString(),
    "roundId" to roundId,
)

private val HeroException.isDailyLimit get() = serverMessage.orEmpty().startsWith("daily cap reached")

private fun Fields?.toEarned(): Earned {
    val delta = this?.get("delta").asFields() ?: return Earned()
    fun amount(key: String) = delta.number(key)?.toInt() ?: 0
    val waiting = this?.get("refs").asFields()?.text("requestId") != null
    return Earned(
        coins = amount("HABIT_TOKENS"),
        sparks = amount("PET_SPARKS"),
        petXp = amount("PET_XP"),
        heroXp = amount("HERO_XP"),
        pointsWaiting = if (waiting) dancePoints else 0,
    )
}

private val dancePoints: Int by lazy { WebData.load("dance_points").jsonPrimitive.int }

/** Saved for every kid, so it isn't something a parent wrote (src/state/store.js). */
private const val USUAL_LOCK_MESSAGE = "Rex says: Great job today!"

private fun Fields.scores(game: String): List<Int> =
    (this[game] as? List<*>).orEmpty().mapNotNull { (it as? Number)?.toInt() }

private fun Fields?.zone(): ZoneId = try {
    this?.text("timeZone")?.let(ZoneId::of) ?: defaultZone
} catch (_: DateTimeException) {
    defaultZone
}

private fun readDay(text: String?, format: DateTimeFormatter): LocalDate? = try {
    text?.let { LocalDate.parse(it, format) }
} catch (_: DateTimeException) {
    null
}

internal fun playStatus(hero: Fields, wallet: Fields?, config: Fields?): PlayStatus {
    val pot = wallet?.get("activityCounts").asFields()?.get("game_coins").asFields()
    val scores = hero["arcadeHighScores"].asFields().orEmpty()
    return PlayStatus(
        level = levelOf(hero),
        petId = hero.text("activePetId") ?: FIRST_PET,
        bestScores = scores.keys.associateWith { scores.scores(it) }.filterValues { it.isNotEmpty() },
        coinsEarned = pot?.number("tokens")?.toInt() ?: 0,
        coinsDay = readDay(pot?.text("day"), DateTimeFormatter.ISO_LOCAL_DATE),
        paused = hero["isScreenTimePaused"] == true,
        minutesADay = hero.number("dailyMaxScreenTime")?.toInt() ?: 60,
        minutesUsed = hero.number("screenTimeUsedToday")?.toInt() ?: 0,
        usedDay = readDay(hero.text("screenTimeUsageDate"), webDay),
        minutesSaved = hero.number("screenTimeMinutes")?.toInt(),
        lockMessage = hero.text("screenTimeLockMessage")?.takeUnless { it.startsWith(USUAL_LOCK_MESSAGE) },
        bedtime = config.toBedtime(),
        zone = config.zone(),
    )
}

/** The same order as resolveHeroPersonalization in shared/heroPersonalization.js. */
internal fun levelOf(hero: Fields): GameLevel {
    val chosen = when (hero.text("gameDifficulty")?.lowercase(Locale.US)) {
        "easy" -> GameLevel.Easy
        "medium" -> GameLevel.Medium
        "hard" -> GameLevel.Hard
        else -> null
    }
    val reading = when (hero.text("readingLevel")?.lowercase(Locale.US)) {
        "pre_reader" -> GameLevel.Easy
        "early" -> GameLevel.Medium
        "independent" -> GameLevel.Hard
        else -> null
    }
    val age = when (hero["storyProfile"].asFields()?.text("ageBand")) {
        "3-4" -> GameLevel.Easy
        "7-8" -> GameLevel.Hard
        else -> null
    }
    return chosen ?: reading ?: age ?: GameLevel.Medium
}
