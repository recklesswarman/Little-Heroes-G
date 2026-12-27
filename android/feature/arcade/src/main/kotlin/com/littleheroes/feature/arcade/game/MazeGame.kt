package com.littleheroes.feature.arcade.game

import com.littleheroes.core.contract.LearningLevel
import kotlin.math.abs
import kotlin.math.sign
import kotlin.random.Random

/** Maze Explorer (src/arcade/MazeExplorerGame.js). Cells are numbered row by row. */
class MazeGame(level: LearningLevel, random: Random = Random.Default) : BigGame(level, random) {
    override val longestStep get() = 0.08f

    var columns = 0
        private set
    var rows = 0
        private set
    var walls = BooleanArray(0)
        private set
    var stars = BooleanArray(0)
        private set
    var visited = BooleanArray(0)
        private set

    /** The shortest way to the treasure. Easy shows it as dots. */
    var way: List<Int> = emptyList()
        private set
    var at = 0
        private set

    /** Where the hero is drawn. It glides to [at]. */
    var heroColumn = 0f
        private set
    var heroRow = 0f
        private set
    val goal: Int get() = columns * rows - 1
    val showsWay: Boolean get() = level == LearningLevel.Easy

    init {
        build()
    }

    /** Every level has its own size, so a new level means a new maze. */
    override fun levelChanged() = build()

    fun moveBy(columnStep: Int, rowStep: Int) {
        if (over) return
        val column = at % columns + columnStep
        val row = at / columns + rowStep
        if (column !in 0 until columns || row !in 0 until rows || walls[row * columns + column]) {
            onCue(GameCue.Miss)
            return
        }
        at = row * columns + column
        visited[at] = true
        if (stars[at]) {
            stars[at] = false
            score += STAR_SCORE
            sparks.burst(column + 0.5f, row + 0.5f, YELLOW, 12)
            onCue(GameCue.Catch)
        } else {
            onCue(GameCue.Turn)
        }
        if (at == goal) {
            score += TREASURE_SCORE
            finish(cleared = true)
        }
    }

    /** A tap anywhere: one step toward that cell. */
    fun moveToward(cell: Int) {
        if (cell !in 0..goal) return
        val columnsAway = cell % columns - at % columns
        val rowsAway = cell / columns - at / columns
        when {
            columnsAway == 0 && rowsAway == 0 -> return
            abs(columnsAway) >= abs(rowsAway) -> moveBy(columnsAway.sign, 0)
            else -> moveBy(0, rowsAway.sign)
        }
    }

    override fun advance(dt: Float) {
        val glide = minOf(1f, dt * 14f)
        heroColumn += (at % columns - heroColumn) * glide
        heroRow += (at / columns - heroRow) * glide
    }

    private fun build() {
        val (wide, high, starCount) = when (level) {
            LearningLevel.Easy -> Triple(7, 5, 4)
            LearningLevel.Medium -> Triple(9, 7, 7)
            LearningLevel.Hard -> Triple(11, 9, 9)
        }
        columns = wide
        rows = high
        walls = BooleanArray(wide * high) { true }
        carve()
        walls[goal] = false
        walls[goal - 1] = false
        walls[goal - columns] = false
        if (level == LearningLevel.Easy) {
            // A few more openings, so a small child has more than one way.
            for (row in 1 until rows - 1) for (column in 1 until columns - 1) {
                if (chance(0.35f)) walls[row * columns + column] = false
            }
        }
        way = shortestWay()
        stars = BooleanArray(walls.size)
        (1 until goal).filter { !walls[it] }.shuffled(random).take(starCount).forEach { stars[it] = true }
        visited = BooleanArray(walls.size).also { it[0] = true }
        at = 0
        heroColumn = 0f
        heroRow = 0f
    }

    /** Digs from the start in steps of two cells, and goes back whenever it is stuck. */
    private fun carve() {
        walls[0] = false
        val trail = ArrayDeque(listOf(0))
        while (trail.isNotEmpty()) {
            val cell = trail.last()
            val next = neighbors(cell, steps = 2).filter { walls[it] }.randomOrNull(random)
            if (next == null) {
                trail.removeLast()
            } else {
                walls[(cell + next) / 2] = false
                walls[next] = false
                trail.addLast(next)
            }
        }
    }

    private fun neighbors(cell: Int, steps: Int): List<Int> {
        val column = cell % columns
        val row = cell / columns
        return buildList {
            if (row - steps >= 0) add(cell - steps * columns)
            if (row + steps < rows) add(cell + steps * columns)
            if (column - steps >= 0) add(cell - steps)
            if (column + steps < columns) add(cell + steps)
        }
    }

    private fun shortestWay(): List<Int> {
        val cameFrom = IntArray(walls.size) { -1 }
        cameFrom[0] = 0
        val line = ArrayDeque(listOf(0))
        while (line.isNotEmpty() && cameFrom[goal] < 0) {
            val cell = line.removeFirst()
            for (next in neighbors(cell, steps = 1)) {
                if (walls[next] || cameFrom[next] >= 0) continue
                cameFrom[next] = cell
                line.addLast(next)
            }
        }
        return generateSequence(goal) { cell -> cameFrom[cell].takeIf { cell != 0 } }.toList().reversed()
    }

    private companion object {
        const val STAR_SCORE = 30
        const val TREASURE_SCORE = 150
    }
}
