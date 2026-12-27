package com.littleheroes.core.testing

import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.data.ArcadeKid
import com.littleheroes.core.data.ArcadeRepository
import com.littleheroes.core.data.BigRound
import com.littleheroes.core.data.Earned
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update

/** Pays up to the day's coins, like the server. Offline, everything is on its way. */
class FakeArcade(private val services: FakeKidServices, private val record: (String) -> Unit) : ArcadeRepository {
    override val kid = MutableStateFlow(
        ArcadeKid(
            LearningLevel.Medium,
            mapOf(
                "starlight_runner" to listOf(240, 180, 95),
                "germ_busters" to listOf(320, 210, 150),
                "bubble_cannon" to listOf(405, 300),
                "maze_explorer" to listOf(330, 240, 210),
            ),
        ),
    )

    override suspend fun finishBigGame(round: BigRound): Earned {
        record("finishBigGame ${round.game} ${round.score}")
        val earned = pay(5 + minOf(10, round.score / 50)) { Earned(it, sparks = 5 + minOf(5, round.score / 100)) }
        kid.update {
            val best = (it.bestScores[round.game].orEmpty() + round.score).sortedDescending().take(3)
            it.copy(bestScores = it.bestScores + (round.game to best))
        }
        return earned
    }

    override suspend fun finishQuickGame(game: String, roundId: String, coins: Int, petXp: Int): Earned {
        record("finishQuickGame $game $coins $petXp")
        return pay(coins) { Earned(it, petXp = petXp) }
    }

    override suspend fun finishDance(dance: String, title: String, roundId: String): Earned {
        record("finishDance $dance")
        return Earned(coins = 40, sparks = 10, heroXp = 60, pointsWaiting = 10)
    }

    private fun pay(asked: Int, earned: (Int) -> Earned): Earned {
        if (!services.online.value) return Earned(onItsWay = true)
        val time = services.playTime.playTime
        val coins = minOf(asked.toLong(), time.value.gameCoinsLeft)
        time.update { it.copy(gameCoinsLeft = it.gameCoinsLeft - coins) }
        return earned(coins.toInt())
    }
}
