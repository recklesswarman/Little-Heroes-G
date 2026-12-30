package com.littleheroes.feature.arcade.game

import com.littleheroes.core.contract.LearningLevel
import kotlin.random.Random

/** Something that just happened in a game, for a sound or a cheer. */
enum class GameCue { Jump, HighJump, Catch, Bump, Pop, BigPop, Miss, Turn, Win, End }

/**
 * The rules of one big arcade game, ported from src/arcade. No drawing and no Android code.
 *
 * [step] runs once per frame on a slow tablet, so nothing it calls may create objects: things
 * that come and go live in arrays of a fixed size. GameLoopTest measures this.
 */
abstract class BigGame(level: LearningLevel, protected val random: Random) {
    var level: LearningLevel = level
        private set
    var score: Int = 0
        protected set
    var streak: Int = 0
        protected set
    var over: Boolean = false
        private set

    /** Reached the goal, rather than running out of time or hearts. */
    var cleared: Boolean = false
        private set

    val sparks = Sparks(random)
    var onCue: (GameCue) -> Unit = {}

    /** The longest step in seconds, so that a slow frame can't jump over things. */
    protected open val longestStep: Float get() = 0.1f

    fun step(seconds: Float) {
        if (over) return
        val dt = seconds.coerceIn(0f, longestStep)
        advance(dt)
        sparks.step(dt)
    }

    protected abstract fun advance(dt: Float)

    /** Takes effect at once, as on the web. The score stays. */
    fun changeLevel(next: LearningLevel) {
        if (over || next == level) return
        level = next
        levelChanged()
    }

    protected open fun levelChanged() = Unit

    protected fun finish(cleared: Boolean) {
        if (over) return
        this.cleared = cleared
        over = true
        onCue(if (cleared) GameCue.Win else GameCue.End)
    }

    protected fun chance(odds: Float) = random.nextFloat() < odds
}

/** Little dots that fly off when something pops. When all are in use, the oldest goes. */
class Sparks(private val random: Random) {
    val x = FloatArray(MOST)
    val y = FloatArray(MOST)
    val size = FloatArray(MOST)
    val color = IntArray(MOST)

    /** Seconds left. 0 or less: not in use. */
    val life = FloatArray(MOST)
    private val vx = FloatArray(MOST)
    private val vy = FloatArray(MOST)
    private var next = 0

    /** 0 to 1, for drawing. */
    fun alpha(i: Int) = (life[i] / 0.5f).coerceIn(0f, 1f)

    fun burst(atX: Float, atY: Float, argb: Int, count: Int, speed: Float = 140f, up: Float = 0f) {
        repeat(count) {
            val i = next
            next = (next + 1) % MOST
            x[i] = atX
            y[i] = atY
            vx[i] = (random.nextFloat() - 0.5f) * speed
            vy[i] = (random.nextFloat() - 0.5f) * speed - up
            size[i] = 3f + random.nextFloat() * 4f
            life[i] = 0.45f + random.nextFloat() * 0.3f
            color[i] = argb
        }
    }

    fun step(dt: Float) {
        for (i in 0 until MOST) {
            if (life[i] <= 0f) continue
            x[i] += vx[i] * dt
            y[i] += vy[i] * dt
            life[i] -= dt
        }
    }

    companion object {
        const val MOST = 96
    }
}
