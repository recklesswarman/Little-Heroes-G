package com.littleheroes.feature.arcade.game

import com.littleheroes.core.contract.LearningLevel
import kotlin.math.hypot
import kotlin.math.ln
import kotlin.math.sqrt
import kotlin.random.Random

/**
 * Starlight Dino Runner (src/arcade/StarlightRunnerGame.js). Positions are in the web's pixels,
 * with the ground at y = 0 and up as minus.
 */
class RunnerGame(level: LearningLevel, random: Random = Random.Default) : BigGame(level, random) {
    private class Rules(
        val hearts: Int,
        val speed: Float,
        val topSpeed: Float,
        val faster: Float,
        val fasterEvery: Float,
        val gap: Float,
        val gapMore: Float,
        val safeSeconds: Float,
    )

    private var rules = rulesFor(level)

    /** How much of the path is in view. Things enter at its right edge. */
    var width: Float = 760f

    var distance = 0f
        private set
    var hearts = rules.hearts
        private set

    /** Easy never loses a heart. */
    val endless: Boolean get() = level == LearningLevel.Easy
    var speed = rules.speed
        private set
    private var fruits = 0

    /** Top of the runner. */
    var runnerY = -SIZE
        private set
    private var fallSpeed = 0f
    private var jumps = 0
    val onGround: Boolean get() = jumps == 0

    /** Degrees, while turning over in a second jump. */
    var turn = 0f
        private set

    /** Above 0 just after a bump. */
    var stumble = 0f
        private set
    var safe = 0f
        private set

    val blockX = FloatArray(MOST_BLOCKS)
    val blockKind = IntArray(MOST_BLOCKS) { NONE }
    private val blockHit = BooleanArray(MOST_BLOCKS)
    val fruitX = FloatArray(MOST_FRUIT)
    val fruitY = FloatArray(MOST_FRUIT)
    val fruitKind = IntArray(MOST_FRUIT) { NONE }

    private var sinceBlock = 0f
    private var nextBlock = nextGap()
    private var sinceFruit = 0f

    /** Tap once to jump, and once more in the air to go higher. */
    fun jump() {
        if (over) return
        when (jumps) {
            0 -> {
                fallSpeed = JUMP
                jumps = 1
                onCue(GameCue.Jump)
                sparks.burst(RUNNER_X + 20f, 0f, GREEN, 8, speed = 80f, up = 20f)
            }
            1 -> {
                fallSpeed = JUMP * 0.9f
                jumps = 2
                turn = 0f
                onCue(GameCue.HighJump)
                sparks.burst(RUNNER_X + 20f, runnerY + 20f, BLUE, 12, speed = 80f, up = 20f)
            }
        }
    }

    override fun levelChanged() {
        rules = rulesFor(level)
        if (endless || hearts > rules.hearts || hearts <= 0) hearts = rules.hearts
        speed = speedNow()
    }

    private fun speedNow() =
        minOf(rules.topSpeed, rules.speed + (distance / rules.fasterEvery).toInt() * rules.faster)

    override fun advance(dt: Float) {
        distance += speed * dt * 0.1f
        score = (distance + fruits * FRUIT_SCORE).toInt()
        speed = speedNow()
        if (endless && distance >= EASY_GOAL) {
            finish(cleared = true)
            return
        }
        moveRunner(dt)
        if (safe > 0f) safe -= dt
        if (stumble > 0f) stumble -= dt

        sinceBlock += dt
        if (sinceBlock > nextBlock) {
            sinceBlock = 0f
            nextBlock = nextGap()
            addBlock()
        }
        sinceFruit += dt
        if (sinceFruit > FRUIT_EVERY) {
            sinceFruit = 0f
            addFruit()
        }
        moveBlocks(dt)
        moveFruit(dt)
    }

    private fun moveRunner(dt: Float) {
        if (jumps == 0) return
        fallSpeed += GRAVITY * dt
        runnerY += fallSpeed * dt
        if (jumps == 2) turn += Math.toDegrees(dt * 9.0).toFloat()
        if (runnerY >= -SIZE) {
            runnerY = -SIZE
            fallSpeed = 0f
            jumps = 0
            turn = 0f
        }
    }

    private fun moveBlocks(dt: Float) {
        for (i in 0 until MOST_BLOCKS) {
            val kind = blockKind[i]
            if (kind == NONE) continue
            blockX[i] -= speed * dt
            if (!blockHit[i] && touches(blockX[i], kind)) {
                blockHit[i] = true
                bump()
                if (over) return
            }
            if (blockX[i] < -60f) blockKind[i] = NONE
        }
    }

    /** Smaller than the pictures, so a near miss counts as a miss. */
    private fun touches(x: Float, kind: Int): Boolean {
        val left = x + 6f
        val right = x + BLOCK_WIDTH[kind] - 6f
        val top = BLOCK_TOP[kind] + 6f
        val bottom = BLOCK_TOP[kind] + BLOCK_HEIGHT[kind] - 4f
        return RUNNER_X + 8f < right && RUNNER_X + SIZE - 8f > left &&
            runnerY + 6f < bottom && runnerY + SIZE - 4f > top
    }

    private fun bump() {
        if (safe > 0f) return
        onCue(GameCue.Bump)
        if (endless) {
            fallSpeed = -220f
            if (jumps == 0) jumps = 1
            stumble = 0.6f
            sparks.burst(RUNNER_X + 20f, runnerY + 20f, ORANGE, 8)
            return
        }
        hearts--
        streak = 0
        safe = rules.safeSeconds
        stumble = 0.5f
        sparks.burst(RUNNER_X + 20f, runnerY + 20f, ORANGE, 14)
        if (hearts <= 0) finish(cleared = false)
    }

    private fun moveFruit(dt: Float) {
        for (i in 0 until MOST_FRUIT) {
            if (fruitKind[i] == NONE) continue
            fruitX[i] -= speed * dt
            if (hypot(RUNNER_X + 20f - fruitX[i], runnerY + 20f - fruitY[i]) < 32f) {
                fruitKind[i] = NONE
                fruits++
                streak++
                onCue(GameCue.Catch)
                sparks.burst(fruitX[i], fruitY[i], YELLOW, 10)
            } else if (fruitX[i] < -40f) {
                fruitKind[i] = NONE
            }
        }
    }

    private fun addBlock() {
        val i = freeSlot(blockKind)
        if (i < 0) return
        blockKind[i] = random.nextInt(BLOCK_WIDTH.size)
        blockX[i] = width + 20f
        blockHit[i] = false
    }

    private fun addFruit() {
        val i = freeSlot(fruitKind)
        if (i < 0) return
        fruitKind[i] = random.nextInt(FRUIT_KINDS)
        fruitX[i] = width + 20f
        fruitY[i] = FRUIT_HEIGHTS[random.nextInt(FRUIT_HEIGHTS.size)]
    }

    private fun freeSlot(kinds: IntArray): Int {
        for (i in kinds.indices) if (kinds[i] == NONE) return i
        return -1
    }

    /**
     * The web rolls the dice again on each of its 60 frames a second once [Rules.gap] has passed.
     * This gives the same spread of waiting times at any frame rate.
     */
    private fun nextGap(): Float =
        rules.gap + sqrt(-2f * ln(1f - random.nextFloat()) * rules.gapMore / 60f)

    companion object {
        const val NONE = -1
        const val RUNNER_X = 75f
        const val SIZE = 44f

        /** Log, crystal, puddle. */
        val BLOCK_WIDTH = floatArrayOf(36f, 32f, 40f)
        val BLOCK_HEIGHT = floatArrayOf(32f, 36f, 20f)
        val BLOCK_TOP = floatArrayOf(-30f, -34f, -18f)
        const val FRUIT_KINDS = 4
        private val FRUIT_HEIGHTS = floatArrayOf(-35f, -80f, -135f)
        private const val MOST_BLOCKS = 10
        private const val MOST_FRUIT = 16
        private const val GRAVITY = 800f
        private const val JUMP = -400f
        private const val FRUIT_EVERY = 0.9f
        private const val FRUIT_SCORE = 25
        private const val EASY_GOAL = 350f

        private fun rulesFor(level: LearningLevel) = when (level) {
            LearningLevel.Easy -> Rules(3, 190f, 190f, 0f, 150f, 2.4f, 1.2f, 1.6f)
            LearningLevel.Medium -> Rules(3, 230f, 360f, 15f, 150f, 1.6f, 1.2f, 1.6f)
            LearningLevel.Hard -> Rules(3, 275f, 440f, 20f, 120f, 1.1f, 0.8f, 1.0f)
        }
    }
}
