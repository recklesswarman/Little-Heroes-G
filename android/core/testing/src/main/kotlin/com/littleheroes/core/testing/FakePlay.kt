package com.littleheroes.core.testing

import com.littleheroes.core.data.BigRound
import com.littleheroes.core.data.Earned
import com.littleheroes.core.data.GameLevel
import com.littleheroes.core.data.PlayRepository
import com.littleheroes.core.data.PlayStatus
import com.littleheroes.core.data.gameCoinsADay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import java.time.Instant
import java.time.LocalDate

/** One made-up kid who has played a little today. Pays up to the day's coins, like the server. */
class FakePlay(private val today: Instant, private val record: (String) -> Unit) : PlayRepository {
    val status = MutableStateFlow(
        PlayStatus(
            level = GameLevel.Medium,
            petId = "1",
            bestScores = mapOf(
                "starlight_runner" to listOf(240, 180, 95),
                "germ_busters" to listOf(320, 210, 150),
                "bubble_cannon" to listOf(405, 300),
                "maze_explorer" to listOf(330, 240, 210),
            ),
            coinsEarned = 20,
            coinsDay = today.atZone(PlayStatus().zone).toLocalDate(),
            minutesADay = 60,
            minutesUsed = 20,
            usedDay = today.atZone(PlayStatus().zone).toLocalDate(),
            minutesSaved = 45,
        ),
    )

    override fun status(heroId: String): Flow<PlayStatus> = status

    override suspend fun finishBigGame(heroId: String, petId: String?, round: BigRound): Earned {
        record("finishBigGame $heroId ${round.game} ${round.score}")
        val coins = pay(5 + minOf(10, round.score / 50))
        status.update {
            val best = (it.bestScores[round.game].orEmpty() + round.score).sortedDescending().take(3)
            it.copy(bestScores = it.bestScores + (round.game to best))
        }
        return Earned(coins, sparks = 5 + minOf(5, round.score / 100))
    }

    override suspend fun finishQuickGame(heroId: String, petId: String?, game: String, roundId: String, coins: Int, petXp: Int): Earned {
        record("finishQuickGame $heroId $game $coins $petXp")
        return Earned(pay(coins), petXp = petXp)
    }

    override suspend fun finishDance(heroId: String, petId: String?, dance: String, title: String, roundId: String): Earned {
        record("finishDance $heroId $dance")
        return Earned(coins = 40, sparks = 10, heroXp = 60, pointsWaiting = 10)
    }

    override suspend fun usePlayMinute(heroId: String) {
        record("usePlayMinute $heroId")
        status.update { it.copy(minutesUsed = it.minutesUsed + 1, minutesSaved = it.minutesSaved?.minus(1)) }
    }

    private fun pay(asked: Int): Int {
        val coins = minOf(asked, gameCoinsADay - status.value.coinsEarned)
        status.update { it.copy(coinsEarned = it.coinsEarned + coins) }
        return coins
    }
}
