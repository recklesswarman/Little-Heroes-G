package com.littleheroes.feature.arcade

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.data.BigRound
import com.littleheroes.core.data.Earned
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.KidServices
import com.littleheroes.core.data.PlayLock
import com.littleheroes.core.data.PlayTime
import com.littleheroes.core.data.gameCoinsADay
import com.littleheroes.feature.arcade.game.BigGame
import com.littleheroes.feature.arcade.game.DanceRound
import com.littleheroes.feature.arcade.game.GameCue
import com.littleheroes.feature.arcade.game.GermGame
import com.littleheroes.feature.arcade.game.QuickGame
import com.littleheroes.feature.arcade.game.RunnerGame
import kotlinx.coroutines.launch
import java.util.UUID
import kotlin.math.ceil

private const val CONFETTI_COINS = 5

/** One round of anything in the arcade. */
internal sealed interface Round {
    class Big(val game: BigGame) : Round
    class Quick(val game: QuickGame) : Round
    class Moves(val dance: DanceRound) : Round
}

internal sealed interface Phase {
    data object On : Phase
    data object Paused : Phase

    /** The round is over and the server is working out the pay. */
    data object Paying : Phase

    /** The pay didn't go through. Trying again can't pay twice. */
    data object NotPaid : Phase

    data class Done(
        val earned: Earned,
        val won: Boolean,
        val isBest: Boolean = false,
        /** Best first. Empty for games without scores. */
        val top: List<Int> = emptyList(),
        /** Some or all coins stayed out because today's are used up. */
        val coinsUsedUp: Boolean = false,
    ) : Phase

    /** Bedtime came, a parent paused play, or the minutes ran out. [kept] is from the round that this ended. */
    data class Locked(val kept: Earned = Earned()) : Phase
}

/**
 * Runs one game or dance: the clock, pausing, play minutes and pay. It lives as long as the
 * page, so turning the tablet doesn't end a round.
 */
internal class RoundViewModel(
    private val playing: Playing,
    private val services: KidServices,
) : ViewModel() {
    var level by mutableStateOf(playing.level)
        private set
    var round by mutableStateOf(newRound())
        private set
    var phase by mutableStateOf<Phase>(Phase.On)
        private set
    private var time by mutableStateOf<PlayTime?>(null)
    var bestScores by mutableStateOf(emptyList<Int>())
        private set

    /** Of a big game. Changes only when the number does, so the page isn't redrawn every frame. */
    var score by mutableIntStateOf(0)
        private set

    /** The runner's hearts and the germs' clock, kept here for the same reason. */
    var heartsShown by mutableIntStateOf(3)
        private set
    var secondsShown by mutableIntStateOf(0)
        private set

    /** Why the games are closed, once [Phase.Locked]. */
    val lock: PlayLock? get() = time?.lock

    /** A big game stands still until the first tap. */
    var started by mutableStateOf(false)
        private set
    var onCue: (GameCue) -> Unit = {}

    private var roundId = UUID.randomUUID().toString()
    private var scoresBefore = emptyList<Int>()
    private var secondsPlayed = 0f

    /** A lock ended the round. It pays what is earned so far, and there is no other round after it. */
    private var isCutShort = false

    init {
        listen()
        showNumbers()
        viewModelScope.launch {
            services.playTime.playTime.collect {
                time = it
                lockIfNeeded()
            }
        }
        if (playing is Playing.Game) {
            viewModelScope.launch { services.arcade.kid.collect { bestScores = it.bestScores[playing.game.key].orEmpty() } }
        }
    }

    private fun newRound(): Round = when (playing) {
        is Playing.Game -> playing.game.newRound(level)
        is Playing.Dancing -> Round.Moves(DanceRound(level, playing.dance.moves.map { it.isFreeze }))
    }

    private fun listen() {
        val pass = { cue: GameCue -> onCue(cue) }
        when (val now = round) {
            is Round.Big -> now.game.onCue = pass
            is Round.Quick -> now.game.onCue = pass
            is Round.Moves -> now.dance.onCue = pass
        }
    }

    /** Dances and exercise stay open. */
    private fun lockIfNeeded() {
        if (playing is Playing.Dancing || phase !is Phase.On && phase !is Phase.Paused) return
        if (lock == null) return
        showNumbers()
        if (hasPart) {
            isCutShort = true
            pay()
        } else {
            phase = Phase.Locked()
        }
    }

    /** Whether the round that runs now has earned something already. */
    private val hasPart: Boolean
        get() = when (val now = round) {
            is Round.Big -> score > 0
            is Round.Quick -> now.game.coinsSoFar > 0
            is Round.Moves -> false
        }

    fun begin() {
        if (phase is Phase.On) started = true
    }

    /** Once per frame. */
    fun step(seconds: Float) {
        if (phase !is Phase.On) return
        when (val now = round) {
            is Round.Big -> {
                if (!started) return
                now.game.step(seconds)
                countMinute(seconds)
                showNumbers()
                if (now.game.over) finish()
            }
            is Round.Quick -> {
                now.game.step(seconds)
                if (now.game.over) finish()
            }
            is Round.Moves -> {
                if (!started) return
                now.dance.step(seconds)
                if (now.dance.over) finish()
            }
        }
    }

    private fun showNumbers() {
        val game = (round as? Round.Big)?.game ?: return
        if (game.score != score) score = game.score
        if (game is RunnerGame && game.hearts != heartsShown) heartsShown = game.hearts
        if (game is GermGame) ceil(game.timeLeft).toInt().let { if (it != secondsShown) secondsShown = it }
    }

    /** Only big games use up play minutes. Paused time doesn't count. */
    private fun countMinute(seconds: Float) {
        secondsPlayed += seconds.coerceAtMost(1f)
        if (secondsPlayed < 60f) return
        secondsPlayed -= 60f
        try {
            services.playTime.played(1)
        } catch (_: HeroException) {
            // The kid was removed from the family. The minute is a gift.
        }
    }

    fun pause() {
        if (phase is Phase.On) phase = Phase.Paused
    }

    fun resume() {
        if (phase is Phase.Paused) phase = Phase.On
    }

    fun nextLevel() {
        if (phase !is Phase.On) return
        level = LearningLevel.entries[(level.ordinal + 1) % LearningLevel.entries.size]
        when (val now = round) {
            is Round.Big -> {
                now.game.changeLevel(level)
                showNumbers()
            }
            else -> restart()
        }
    }

    /** True when leaving now would first pay a big game's points. */
    val hasPointsToPay: Boolean
        get() = round is Round.Big && score > 0 && (phase is Phase.On || phase is Phase.Paused)

    /** @return true when the page can close. */
    fun stop(): Boolean {
        if (!hasPointsToPay) return true
        finish()
        return false
    }

    fun again() {
        if (phase !is Phase.Done) return
        restart()
        phase = Phase.On
        lockIfNeeded()
    }

    private fun restart() {
        round = newRound()
        listen()
        showNumbers()
        started = false
        roundId = UUID.randomUUID().toString()
    }

    private fun finish() {
        if (phase is Phase.Paying || phase is Phase.Done) return
        scoresBefore = bestScores
        pay()
    }

    fun pay() {
        phase = Phase.Paying
        viewModelScope.launch {
            phase = try {
                if (isCutShort) Phase.Locked(payForPart(round)) else payFor(round)
            } catch (_: HeroException) {
                Phase.NotPaid
            }
        }
    }

    /** As on the web: a big game pays the same as leaving it with these points. */
    private suspend fun payForPart(round: Round): Earned = when (round) {
        is Round.Big -> services.arcade.finishBigGame(BigRound((playing as Playing.Game).game.key, roundId, score, level, cleared = false, stoppedByLock = true))
        is Round.Quick -> services.arcade.finishQuickGame((playing as Playing.Game).game.key, roundId, round.game.coinsSoFar, petXp = 0)
        is Round.Moves -> Earned()
    }

    private suspend fun payFor(round: Round): Phase {
        val coinsLeft = time?.gameCoinsLeft ?: gameCoinsADay
        return when (round) {
            is Round.Big -> {
                val game = (playing as Playing.Game).game
                val earned = services.arcade.finishBigGame(BigRound(game.key, roundId, score, level, round.game.cleared))
                Phase.Done(
                    earned, won = true, isBest = score > (scoresBefore.firstOrNull() ?: 0),
                    top = (scoresBefore + score).filter { it > 0 }.sortedDescending().take(3),
                    coinsUsedUp = usedUp(earned, coinsLeft, asked = 5 + minOf(10, score / 50)),
                )
            }
            is Round.Quick -> {
                val prize = round.game.prize
                if (!round.game.won) return Phase.Done(Earned(), won = false)
                val earned = services.arcade.finishQuickGame((playing as Playing.Game).game.key, roundId, prize.coins, prize.petXp)
                Phase.Done(earned, won = true, coinsUsedUp = usedUp(earned, coinsLeft, prize.coins))
            }
            is Round.Moves -> {
                val dance = (playing as Playing.Dancing).dance
                Phase.Done(services.arcade.finishDance(dance.key, dance.pay.title, roundId), won = true)
            }
        }
    }

    /** What one blast of confetti on the Disco Floor pays now. */
    val confettiCoins: Int get() = minOf(CONFETTI_COINS.toLong(), time?.gameCoinsLeft ?: gameCoinsADay).toInt()

    /** Each blast pays by itself, out of the same coins a day as the games. */
    fun confetti() {
        val coins = confettiCoins
        if (phase !is Phase.On || coins <= 0) return
        viewModelScope.launch {
            try {
                services.arcade.finishQuickGame("disco_confetti", UUID.randomUUID().toString(), coins, petXp = 0)
            } catch (_: HeroException) {
                // It is a small extra. The round goes on.
            }
        }
    }

    private fun usedUp(earned: Earned, coinsLeft: Long, asked: Int) =
        !earned.onItsWay && earned.coins < asked && (earned.coins == 0 || earned.coins >= coinsLeft)
}
