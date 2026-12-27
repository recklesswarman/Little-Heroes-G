package com.littleheroes.feature.arcade.game

import com.littleheroes.core.contract.LearningLevel
import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin
import kotlin.random.Random

/**
 * Celestial Bubble Cannon (src/arcade/BubbleCannonGame.js). Positions are in the web's pixels
 * from the middle of the top row's left bubble minus one radius: x runs from 0 to [WIDTH].
 */
class CannonGame(level: LearningLevel, random: Random = Random.Default) : BigGame(level, random) {
    override val longestStep get() = 0.08f

    private class Rules(val rows: Int, val dropAfterMisses: Int, val guide: Float, val guideBounces: Boolean)

    private var rules = rulesFor(level)

    /** Bubble colors, [COLUMNS] to a row, or [NONE]. The last cell of every odd row isn't used. */
    val field = IntArray(ROWS * COLUMNS) { i ->
        if (i / COLUMNS < rules.rows && isCell(i / COLUMNS, i % COLUMNS)) random.nextInt(COLORS) else NONE
    }

    /** Radians. Straight up is -PI/2. */
    var aim = -PI.toFloat() / 2f
        private set
    var loaded = random.nextInt(COLORS)
        private set
    var next = random.nextInt(COLORS)
        private set
    var flying = NONE
        private set
    var flyX = 0f
        private set
    var flyY = 0f
        private set
    private var flyVx = 0f
    private var flyVy = 0f
    private var misses = 0

    val guideLength: Float get() = rules.guide
    val guideBounces: Boolean get() = rules.guideBounces

    private val seen = BooleanArray(field.size)
    private val line = IntArray(field.size)
    private val near = IntArray(6)

    fun turnBy(radians: Float) = aimAt(aim + radians)

    fun aimToward(x: Float, y: Float) {
        var angle = atan2(y - CANNON_Y, x - CANNON_X)
        // Below the cannon on the left, atan2 jumps to the other side.
        if (angle > PI / 2) angle -= (2 * PI).toFloat()
        aimAt(angle)
    }

    private fun aimAt(angle: Float) {
        aim = angle.coerceIn(-0.9f * PI.toFloat(), -0.1f * PI.toFloat())
    }

    fun shoot() {
        if (over || flying != NONE) return
        flying = loaded
        flyX = CANNON_X
        flyY = CANNON_Y - 10f
        flyVx = cos(aim) * SPEED
        flyVy = sin(aim) * SPEED
        loaded = next
        next = random.nextInt(COLORS)
        onCue(GameCue.Jump)
    }

    /** The bubbles stay. Only the help with aiming and the falling rows change. */
    override fun levelChanged() {
        rules = rulesFor(level)
    }

    override fun advance(dt: Float) {
        if (flying == NONE) return
        flyX += flyVx * dt
        flyY += flyVy * dt
        if (flyX - RADIUS <= 0f) {
            flyX = RADIUS
            flyVx = -flyVx
        } else if (flyX + RADIUS >= WIDTH) {
            flyX = WIDTH - RADIUS
            flyVx = -flyVx
        }
        val hit = bubbleHit()
        if (flyY <= TOP || hit != NONE) land(hit)
    }

    private fun bubbleHit(): Int {
        var closest = NONE
        var distance = RADIUS * 1.85f
        for (i in field.indices) {
            if (field[i] == NONE) continue
            val d = hypot(flyX - centerX(i), flyY - centerY(i))
            if (d < distance) {
                distance = d
                closest = i
            }
        }
        return closest
    }

    private fun land(hit: Int) {
        val color = flying
        flying = NONE
        val cell = landingCell(hit)
        if (cell == NONE) return
        field[cell] = color
        settle(cell, color)
        if (!over && cell / COLUMNS >= ROWS - 1) reachedTheBottom()
    }

    /** The free cell nearest to the bubble: beside the one it hit, or in the top row. */
    private fun landingCell(hit: Int): Int {
        var best = NONE
        var distance = Float.MAX_VALUE
        fun consider(i: Int) {
            if (field[i] != NONE) return
            val d = hypot(flyX - centerX(i), flyY - centerY(i))
            if (d < distance) {
                distance = d
                best = i
            }
        }
        if (hit == NONE || flyY <= TOP) for (c in 0 until COLUMNS) consider(c)
        if (hit != NONE) for (k in 0 until neighbors(hit)) consider(near[k])
        if (best != NONE) return best
        for (i in field.indices) {
            if (!isCell(i / COLUMNS, i % COLUMNS)) continue
            var touching = i < COLUMNS
            for (k in 0 until neighbors(i)) if (field[near[k]] != NONE) touching = true
            if (touching) consider(i)
        }
        return best
    }

    private fun settle(cell: Int, color: Int) {
        seen.fill(false)
        val group = spread(cell, 0) { field[it] == color }
        if (group < 3) {
            streak = 0
            misses++
            onCue(GameCue.Miss)
            if (rules.dropAfterMisses > 0 && misses % rules.dropAfterMisses == 0) addRow()
            return
        }
        misses = 0
        streak++
        score += group * 15 + streak * 10
        for (k in 0 until group) pop(line[k])
        dropLoose()
        onCue(if (group >= 5) GameCue.BigPop else GameCue.Pop)
        if (field.none { it != NONE }) {
            score += 200
            finish(cleared = true)
        }
    }

    private fun pop(i: Int) {
        sparks.burst(centerX(i), centerY(i), COLOR_VALUES[field[i]], 6)
        field[i] = NONE
    }

    /** Bubbles that no longer hang from the top row fall, for 25 each. */
    private fun dropLoose() {
        seen.fill(false)
        for (c in 0 until COLUMNS) if (field[c] != NONE && !seen[c]) spread(c, 0) { field[it] != NONE }
        for (i in field.indices) {
            if (field[i] == NONE || seen[i]) continue
            score += 25
            pop(i)
        }
    }

    /** Walks from [from] over neighbors that [joins]. They end up in [line]; returns how many. */
    private inline fun spread(from: Int, start: Int, joins: (Int) -> Boolean): Int {
        var done = start
        var end = start
        line[end++] = from
        seen[from] = true
        while (done < end) {
            val count = neighbors(line[done++])
            for (k in 0 until count) {
                val i = near[k]
                if (seen[i] || !joins(i)) continue
                seen[i] = true
                line[end++] = i
            }
        }
        return end
    }

    private fun reachedTheBottom() {
        if (level != LearningLevel.Easy) {
            finish(cleared = false)
            return
        }
        // Easy goes on: the lowest rows burst.
        for (i in (ROWS - 3) * COLUMNS until field.size) if (field[i] != NONE) pop(i)
        onCue(GameCue.BigPop)
    }

    private fun addRow() {
        // An odd row has one cell less, so the cell that moves there from the right edge goes.
        for (i in field.size - 1 downTo COLUMNS) {
            field[i] = if (isCell(i / COLUMNS, i % COLUMNS)) field[i - COLUMNS] else NONE
        }
        for (c in 0 until COLUMNS) field[c] = random.nextInt(COLORS)
        for (c in 0 until COLUMNS) if (field[(ROWS - 2) * COLUMNS + c] != NONE) {
            finish(cleared = false)
            return
        }
    }

    /** Fills [near] and returns how many there are. */
    private fun neighbors(i: Int): Int {
        val row = i / COLUMNS
        val column = i % COLUMNS
        val shift = if (row % 2 == 1) 0 else -1
        var count = 0
        fun add(r: Int, c: Int) {
            if (r in 0 until ROWS && isCell(r, c)) near[count++] = r * COLUMNS + c
        }
        add(row, column - 1)
        add(row, column + 1)
        add(row - 1, column + shift)
        add(row - 1, column + shift + 1)
        add(row + 1, column + shift)
        add(row + 1, column + shift + 1)
        return count
    }

    companion object {
        const val NONE = -1
        const val ROWS = 9
        const val COLUMNS = 8
        const val COLORS = 5
        const val RADIUS = 18f
        const val WIDTH = COLUMNS * RADIUS * 2
        const val HEIGHT = 365f
        const val CANNON_X = WIDTH / 2
        const val CANNON_Y = 326f
        const val ROW_HEIGHT = RADIUS * 1.732f
        private const val SPEED = 620f

        /** A bubble this high has reached the top row. */
        private const val TOP = RADIUS * 2
        val COLOR_VALUES = intArrayOf(0xFF2FC98A.toInt(), BLUE, YELLOW, ORANGE, PURPLE)

        fun isCell(row: Int, column: Int) = column in 0 until (if (row % 2 == 1) COLUMNS - 1 else COLUMNS)
        fun centerX(i: Int) = RADIUS + (if (i / COLUMNS % 2 == 1) RADIUS else 0f) + (i % COLUMNS) * RADIUS * 2
        fun centerY(i: Int) = RADIUS + (i / COLUMNS) * ROW_HEIGHT

        private fun rulesFor(level: LearningLevel) = when (level) {
            LearningLevel.Easy -> Rules(rows = 3, dropAfterMisses = 0, guide = 400f, guideBounces = true)
            LearningLevel.Medium -> Rules(rows = 4, dropAfterMisses = 5, guide = 400f, guideBounces = true)
            LearningLevel.Hard -> Rules(rows = 5, dropAfterMisses = 3, guide = 140f, guideBounces = false)
        }
    }
}
