package com.littleheroes.feature.arcade.game

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.littleheroes.core.contract.LearningLevel
import kotlin.math.ceil
import kotlin.random.Random

/** What a quick game pays when it is won. The server decides what really arrives. */
data class QuickPrize(val coins: Int, val petXp: Int)

/**
 * The rules of one quick game, ported from src/views/DancePartyView.js. The screen shows the
 * fields as they change. The clock starts at the first tap, so a kid can look first.
 */
abstract class QuickGame(val level: LearningLevel, protected val random: Random) {
    var started by mutableStateOf(false)
        private set
    var over by mutableStateOf(false)
        private set
    var won by mutableStateOf(false)
        private set
    var onCue: (GameCue) -> Unit = {}

    protected fun start() {
        started = true
    }

    fun step(seconds: Float) {
        if (started && !over) advance(seconds)
    }

    protected open fun advance(dt: Float) = Unit

    protected fun finish(won: Boolean) {
        if (over) return
        this.won = won
        over = true
        onCue(if (won) GameCue.Win else GameCue.End)
    }

    /** What this round is worth if it ended now. */
    abstract val prize: QuickPrize

    /** Coins that are already earned when a lock ends the round. Games that pay only for a win have none. */
    open val coinsSoFar: Int get() = 0
}

/** Counts down, and shows only whole seconds, so the screen changes once a second. */
class Countdown(seconds: Int) {
    private var left = seconds.toFloat()
    var seconds by mutableIntStateOf(seconds)
        private set
    val done: Boolean get() = left <= 0f

    fun step(dt: Float) {
        left = (left - dt).coerceAtLeast(0f)
        val whole = ceil(left).toInt()
        if (whole != seconds) seconds = whole
    }

    fun restart(from: Int) {
        left = from.toFloat()
        seconds = from
    }
}

/** Berry Popper: pop as many as you can. */
class BerryGame(level: LearningLevel, random: Random = Random.Default) : QuickGame(level, random) {
    private val rules = when (level) {
        LearningLevel.Easy -> Triple(30, 4, 10)
        LearningLevel.Medium -> Triple(20, 5, 10)
        LearningLevel.Hard -> Triple(15, 7, 15)
    }
    val roundSeconds = rules.first
    val clock = Countdown(roundSeconds)
    var score by mutableIntStateOf(0)
        private set
    var popped by mutableIntStateOf(0)
        private set

    /** Which of the [SPOTS] places each berry is at. */
    var berries by mutableStateOf((0 until SPOTS).shuffled(random).take(rules.second))
        private set

    override val prize get() = QuickPrize(coins = maxOf(10, score / 2), petXp = 25)
    override val coinsSoFar get() = score / 2

    fun pop(berry: Int) {
        if (over || berry !in berries.indices) return
        start()
        val free = (0 until SPOTS) - berries.toSet()
        berries = berries.toMutableList().also { it[berry] = free.random(random) }
        score += rules.third
        popped++
        onCue(GameCue.Pop)
    }

    override fun advance(dt: Float) {
        clock.step(dt)
        if (clock.done) finish(won = true)
    }

    companion object {
        const val SPOTS = 11
    }
}

/** Memory Match: find the pairs. [pets] are the ids to choose from. */
class MemoryGame(level: LearningLevel, pets: List<String>, random: Random = Random.Default) : QuickGame(level, random) {
    val pairs = when (level) {
        LearningLevel.Easy -> 3
        LearningLevel.Medium -> 4
        LearningLevel.Hard -> 6
    }.coerceAtMost(pets.distinct().size)
    val cards: List<String> = pets.distinct().shuffled(random).take(pairs).let { it + it }.shuffled(random)

    /** The one or two cards that are turned over but not found. */
    var up by mutableStateOf(emptyList<Int>())
        private set
    var found by mutableStateOf(emptySet<String>())
        private set
    private var lookFor by mutableFloatStateOf(0f)

    /** Two cards that don't match stay up for a moment. */
    val notAPair: Boolean get() = up.size == 2

    override val prize get() = QuickPrize(coins = 25, petXp = 25)

    fun isUp(card: Int) = card in up || cards[card] in found

    fun turn(card: Int) {
        if (over || up.size > 1 || isUp(card)) return
        start()
        up = up + card
        if (up.size < 2) {
            onCue(GameCue.Turn)
        } else if (cards[up[0]] == cards[up[1]]) {
            found = found + cards[card]
            up = emptyList()
            onCue(GameCue.Catch)
            if (found.size == pairs) finish(won = true)
        } else {
            lookFor = 0.9f
            onCue(GameCue.Miss)
        }
    }

    override fun advance(dt: Float) {
        if (up.size < 2) return
        lookFor -= dt
        if (lookFor <= 0f) up = emptyList()
    }
}

/** Disco Floor: hit the pad Rex calls, over and over. */
class DiscoGame(level: LearningLevel, random: Random = Random.Default) : QuickGame(level, random) {
    private val rules = when (level) {
        LearningLevel.Easy -> 5 to 40
        LearningLevel.Medium -> 8 to 30
        LearningLevel.Hard -> 12 to 22
    }
    val goal = rules.first
    val clock = Countdown(rules.second)
    var hits by mutableIntStateOf(0)
        private set
    var wanted by mutableIntStateOf(random.nextInt(PADS))
        private set

    override val prize get() = QuickPrize(coins = 30, petXp = 30)

    fun hit(pad: Int) {
        if (over) return
        start()
        if (pad != wanted) {
            onCue(GameCue.Miss)
            return
        }
        hits++
        if (hits >= goal) {
            finish(won = true)
            return
        }
        // Always another pad, so that a kid can see that the move counted.
        wanted = (wanted + 1 + random.nextInt(PADS - 1)) % PADS
        onCue(GameCue.Catch)
    }

    override fun advance(dt: Float) {
        clock.step(dt)
        if (clock.done) finish(won = false)
    }

    companion object {
        const val PADS = 3
    }
}

/** The colors of Color Dash and Echo Match, each with its own shape for kids who can't tell them apart. */
enum class PlayColor { Red, Blue, Yellow, Green, Cyan, Orange, Amber }

/** Color Dash: tap the right color before the time is up. */
class ColorGame(level: LearningLevel, random: Random = Random.Default) : QuickGame(level, random) {
    private val choiceCount = when (level) {
        LearningLevel.Easy -> 3
        LearningLevel.Medium -> 5
        LearningLevel.Hard -> 7
    }
    val roundSeconds = when (level) {
        LearningLevel.Easy -> 8
        LearningLevel.Medium -> 5
        LearningLevel.Hard -> 3
    }
    val rounds = roundsAt(level)
    val clock = Countdown(roundSeconds)
    var choices by mutableStateOf(PlayColor.entries.shuffled(random).take(choiceCount))
        private set
    var wanted by mutableStateOf(choices.random(random))
        private set

    /** From 1. */
    var round by mutableIntStateOf(1)
        private set
    var right by mutableIntStateOf(0)
        private set
    var lastWasRight by mutableStateOf<Boolean?>(null)
        private set

    override val prize get() = QuickPrize(coins = 15 + right * 5, petXp = 20 + right * 2)
    override val coinsSoFar get() = right * 5

    fun tap(color: PlayColor) {
        if (over) return
        start()
        nextRound(color == wanted)
    }

    override fun advance(dt: Float) {
        clock.step(dt)
        if (clock.done) nextRound(false)
    }

    private fun nextRound(wasRight: Boolean) {
        if (wasRight) right++
        lastWasRight = wasRight
        if (round >= rounds) {
            finish(won = true)
            return
        }
        onCue(if (wasRight) GameCue.Catch else GameCue.Miss)
        round++
        choices = PlayColor.entries.shuffled(random).take(choiceCount)
        wanted = choices.random(random)
        clock.restart(roundSeconds)
    }

    companion object {
        fun roundsAt(level: LearningLevel) = when (level) {
            LearningLevel.Easy -> 6
            LearningLevel.Medium -> 8
            LearningLevel.Hard -> 10
        }
    }
}

/** Echo Match: watch the lights, then play them back. It gets one longer each time. */
class EchoGame(level: LearningLevel, random: Random = Random.Default) : QuickGame(level, random) {
    enum class Turn { Ready, Watch, Play, NextUp }

    val pads: List<PlayColor> =
        listOf(PlayColor.Red, PlayColor.Blue, PlayColor.Yellow, PlayColor.Green).take(if (level == LearningLevel.Easy) 3 else 4)
    private val longest = when (level) {
        LearningLevel.Easy -> 5
        LearningLevel.Medium -> 8
        LearningLevel.Hard -> 12
    }
    private val noteSeconds = when (level) {
        LearningLevel.Easy -> 0.75f
        LearningLevel.Medium -> 0.55f
        LearningLevel.Hard -> 0.38f
    }
    var tune by mutableStateOf(List(if (level == LearningLevel.Easy) 2 else if (level == LearningLevel.Medium) 3 else 4) { pads.random(random) })
        private set
    var turn by mutableStateOf(Turn.Ready)
        private set
    var lit by mutableStateOf<PlayColor?>(null)
        private set
    var onNote: (PlayColor) -> Unit = {}
    private var step = 0
    private var wait = 0f

    override val prize get() = QuickPrize(coins = 20 + tune.size * 3, petXp = 25)

    fun listen() {
        if (over || turn != Turn.Ready) return
        start()
        watch(after = 0.4f)
    }

    fun press(pad: PlayColor) {
        if (over || turn != Turn.Play) return
        light(pad, 0.2f)
        if (tune[step] != pad) {
            finish(won = false)
            return
        }
        if (++step < tune.size) return
        if (tune.size >= longest) {
            finish(won = true)
            return
        }
        turn = Turn.NextUp
        wait = 0.7f
        onCue(GameCue.Catch)
    }

    override fun advance(dt: Float) {
        wait -= dt
        if (wait > 0f) return
        when (turn) {
            Turn.Ready -> Unit
            // After a kid's own press the light goes out again.
            Turn.Play -> lit = null
            Turn.NextUp -> {
                tune = tune + pads.random(random)
                watch(after = 0.3f)
            }
            Turn.Watch -> showNext()
        }
    }

    private fun watch(after: Float) {
        turn = Turn.Watch
        step = 0
        lit = null
        wait = after
    }

    private fun showNext() {
        if (lit != null) {
            // Dark for a moment, so that the same pad twice looks like two notes.
            lit = null
            wait = noteSeconds * 0.3f
            step++
        } else if (step < tune.size) {
            light(tune[step], noteSeconds * 0.7f)
        } else {
            step = 0
            turn = Turn.Play
        }
    }

    private fun light(pad: PlayColor, seconds: Float) {
        lit = pad
        wait = seconds
        onNote(pad)
    }
}
