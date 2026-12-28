package com.littleheroes.core.data

import com.littleheroes.core.contract.WebData
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonPrimitive
import java.time.Instant

internal class HouseholdArcade(private val home: KidHome, private val activities: ActivityRepository) : ArcadeRepository {

    override val kid: Flow<ArcadeKid> = home.hero.map { hero ->
        val scores = hero["arcadeHighScores"].asFields().orEmpty()
        ArcadeKid(Doc("", hero).level(), scores.keys.associateWith { scores.scores(it) }.filterValues { it.isNotEmpty() })
    }.distinctUntilChanged()

    override suspend fun finishBigGame(round: BigRound): Earned {
        val asked = askedForBigGame(round.score)
        val earned = record("arcade", round.game, "arc_${round.roundId}", coins = asked.coins, sparks = asked.sparks)
        if (round.score > 0) keepScore(round)
        return earned
    }

    override suspend fun finishQuickGame(game: String, roundId: String, coins: Int, petXp: Int): Earned {
        val earned = if (coins > 0) record("dance_party", game, "quick_$roundId", coins = coins) else Earned()
        if (petXp <= 0) return earned
        val training = try {
            record("pet_training", petId(), "ptrain_$roundId", petXp = petXp)
        } catch (e: HeroException) {
            // The pet has trained enough for today. The coins are in.
            if (!e.isDailyLimit) throw e
            Earned()
        }
        return earned.copy(petXp = training.petXp, onItsWay = earned.onItsWay || training.onItsWay)
    }

    override suspend fun finishDance(dance: String, title: String, roundId: String): Earned = try {
        val earned = record("movement_routine", dance, "mov_$roundId", title)
        if (earned.coins <= 0) {
            earned
        } else {
            cheerUp()
            earned.copy(pointsWaiting = dancePoints)
        }
    } catch (e: HeroException) {
        when {
            e.serverMessage.orEmpty().startsWith("activity already pending approval") -> Earned(waitsForParent = true)
            e.isDailyLimit -> Earned()
            else -> throw e
        }
    }

    private suspend fun record(
        type: String, id: String, roundId: String, title: String = id, coins: Int = 0, sparks: Int = 0, petXp: Int = 0,
    ): Earned {
        val activity = Activity.play(type, id, title, coins.toLong(), sparks = sparks.toLong(), petXp = petXp.toLong(), roundId = roundId)
        return when (val answer = activities.record(activity)) {
            is Recorded.Saved -> Earned(answer.coins.toInt(), answer.sparks.toInt(), answer.petXp.toInt(), answer.xp.toInt())
            Recorded.Waiting -> Earned(onItsWay = true)
        }
    }

    private fun petId() = home.playingKid().fields.text("activePetId") ?: FIRST_PET

    /** Dancing makes the pet happy (MOVEMENT_ROUTINE_PET_JOY_BOOST and PET_ENERGY_BOOST on the web). */
    private fun cheerUp() {
        val saved = home.playingKid().fields["petSanctuary"]
        val pet = petId()
        val needs = needsAt(saved, pet, home.now()).plus(happy = 25, energy = 20)
        val sanctuary = if (saved.asFields() == null) {
            mapOf("petSanctuary" to withNeeds(null, pet, needs, home.now()))
        } else {
            mapOf("petSanctuary.petNeedsMap.$pet" to needs.toFields(), "petSanctuary.needsLastTendedAt.$pet" to home.now().toEpochMilli())
        }
        home.updateHero(sanctuary + needs.toFields().mapKeys { (need, _) -> "petStatsMap.$pet.$need" })
    }

    private fun keepScore(round: BigRound) {
        val hero = home.playingKid().fields
        val history = (hero["arcadeSessionHistory"] as? List<*>).orEmpty()
        // A second try: the score is in already.
        if (history.any { it.asFields()?.text("roundId") == round.roundId }) return
        val best = (hero["arcadeHighScores"].asFields().orEmpty().scores(round.game) + round.score).sortedDescending().take(3)
        home.updateHero(
            mapOf(
                "arcadeHighScores.${round.game}" to best,
                "arcadeSessionHistory" to (listOf(round.toHistory(home.now())) + history).take(50),
            ),
        )
    }
}

/** What the web asks for (recordArcadeResult in src/state/store.js): 5 to 15 coins and 5 to 10 sparks. */
internal fun askedForBigGame(score: Int) = Earned(
    coins = 5 + minOf(10, score.coerceAtLeast(0) / 50),
    sparks = 5 + minOf(5, score.coerceAtLeast(0) / 100),
)

private fun BigRound.toHistory(at: Instant): Fields = listOfNotNull(
    if (stoppedByLock) "stoppedByLock" to true else null,
    "gameId" to game,
    "score" to score,
    "difficulty" to level.key,
    "cleared" to cleared,
    "strongRound" to (cleared || score >= 100),
    "timestamp" to at.toEpochMilli(),
    "dateIso" to at.toString(),
    "roundId" to roundId,
).toMap()

private val HeroException.isDailyLimit get() = serverMessage.orEmpty().startsWith("daily cap reached")

private val dancePoints: Int by lazy { WebData.load("dance_points").jsonPrimitive.int }

private fun Fields.scores(game: String): List<Int> =
    (this[game] as? List<*>).orEmpty().mapNotNull { (it as? Number)?.toInt() }
