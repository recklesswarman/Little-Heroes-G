package com.littleheroes.feature.arcade.game

import com.littleheroes.core.contract.LearningLevel
import kotlin.random.Random

enum class Germ(val points: Int) { Tartar(10), Cavity(20), Golden(50) }

/** Germ Busters (src/arcade/GermBustersGame.js): germs pop up out of six teeth. */
class GermGame(level: LearningLevel, random: Random = Random.Default) : BigGame(level, random) {
    private enum class Moving { Up, Waiting, Down, Cleaned }

    /** Seconds each germ waits, in the order of [Germ]. */
    private class Rules(val seconds: Float, val every: Float, val waits: FloatArray)

    private var rules = rulesFor(level)
    var timeLeft = rules.seconds
        private set

    /** Null for an empty tooth. */
    val germs = arrayOfNulls<Germ>(TEETH)
    private val moving = Array(TEETH) { Moving.Up }
    private val timer = FloatArray(TEETH)

    /** How far out each germ is, 0 to 1. */
    val out = FloatArray(TEETH)

    /** Above 0 just after a tap on an empty tooth. */
    val ripple = FloatArray(TEETH)
    private var sinceSpawn = 0f
    private var busted = 0

    fun canTap(tooth: Int) = germs[tooth] != null && moving[tooth] != Moving.Cleaned

    /** @return the germ that was cleaned, or null for an empty tooth. */
    fun tap(tooth: Int): Germ? {
        if (over) return null
        val germ = germs[tooth]
        if (germ == null || moving[tooth] == Moving.Cleaned) {
            ripple[tooth] = 0.4f
            if (level != LearningLevel.Easy) streak = 0
            onCue(GameCue.Miss)
            return null
        }
        moving[tooth] = Moving.Cleaned
        timer[tooth] = 0.35f
        busted++
        streak++
        score += germ.points
        onCue(if (germ == Germ.Golden) GameCue.BigPop else GameCue.Pop)
        return germ
    }

    /** A new level changes how germs behave from now on. The clock keeps running, as on the web. */
    override fun levelChanged() {
        rules = rulesFor(level)
    }

    override fun advance(dt: Float) {
        timeLeft = (timeLeft - dt).coerceAtLeast(0f)
        if (timeLeft <= 0f) {
            finish(cleared = busted > 0)
            return
        }
        sinceSpawn += dt
        if (sinceSpawn > rules.every) {
            sinceSpawn = 0f
            spawn()
        }
        for (i in 0 until TEETH) {
            if (ripple[i] > 0f) ripple[i] -= dt
            if (germs[i] != null) move(i, dt)
        }
    }

    private fun move(i: Int, dt: Float) {
        when (moving[i]) {
            Moving.Up -> {
                out[i] = minOf(1f, out[i] + dt * 4f)
                if (out[i] >= 1f) {
                    moving[i] = Moving.Waiting
                    timer[i] = rules.waits[germs[i]!!.ordinal]
                }
            }
            Moving.Waiting -> {
                timer[i] -= dt
                if (timer[i] <= 0f) moving[i] = Moving.Down
            }
            Moving.Down -> {
                out[i] = maxOf(0f, out[i] - dt * 3.5f)
                if (out[i] <= 0f) germs[i] = null
            }
            Moving.Cleaned -> {
                timer[i] -= dt
                out[i] = maxOf(0f, out[i] - dt * 2.5f)
                if (timer[i] <= 0f) germs[i] = null
            }
        }
    }

    private fun spawn() {
        var empty = 0
        for (germ in germs) if (germ == null) empty++
        if (empty == 0) return
        val wanted = when (level) {
            LearningLevel.Easy -> 1
            LearningLevel.Medium -> if (empty >= 3 && chance(0.4f)) 2 else 1
            LearningLevel.Hard -> if (empty >= 3 && chance(0.4f)) 3 else if (empty >= 2 && chance(0.7f)) 2 else 1
        }
        repeat(minOf(wanted, empty)) {
            popUp(random.nextInt(empty))
            empty--
        }
    }

    /** Fills the [nth] empty tooth. */
    private fun popUp(nth: Int) {
        var left = nth
        for (i in 0 until TEETH) {
            if (germs[i] != null) continue
            if (left-- > 0) continue
            val roll = random.nextFloat()
            germs[i] = if (roll < 0.2f) Germ.Golden else if (roll < 0.55f) Germ.Cavity else Germ.Tartar
            moving[i] = Moving.Up
            out[i] = 0f
            return
        }
    }

    companion object {
        const val TEETH = 6

        private fun rulesFor(level: LearningLevel) = when (level) {
            LearningLevel.Easy -> Rules(40f, 1.6f, floatArrayOf(3.0f, 2.8f, 2.5f))
            LearningLevel.Medium -> Rules(30f, 1.1f, floatArrayOf(2.2f, 1.8f, 1.4f))
            LearningLevel.Hard -> Rules(30f, 0.75f, floatArrayOf(1.55f, 1.25f, 0.95f))
        }
    }
}
