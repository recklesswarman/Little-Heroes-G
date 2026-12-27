package com.littleheroes.feature.arcade.game

import com.littleheroes.core.data.GameLevel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

private const val FRAME = 1f / 60f

private fun BigGame.play(seconds: Float, eachFrame: () -> Unit = {}) {
    var left = seconds
    while (left > 0f && !over) {
        eachFrame()
        step(FRAME)
        left -= FRAME
    }
}

class RunnerGameTest {
    @Test
    fun `without jumping, three bumps end the round`() {
        val game = RunnerGame(GameLevel.Medium, Random(1))
        game.play(60f)
        assertTrue(game.over)
        assertFalse(game.cleared)
        assertEquals(0, game.hearts)
    }

    @Test
    fun `easy never ends badly and stops at the camp`() {
        val game = RunnerGame(GameLevel.Easy, Random(1))
        game.play(60f)
        assertTrue(game.over && game.cleared)
        assertEquals(3, game.hearts)
        assertTrue(game.score >= 350)
    }

    @Test
    fun `a second jump goes higher, a third does nothing`() {
        fun highest(jumps: Int): Float {
            val game = RunnerGame(GameLevel.Medium, Random(1))
            var top = 0f
            repeat(60) { frame ->
                if (frame % 15 == 0 && frame / 15 < jumps) game.jump()
                game.step(FRAME)
                top = minOf(top, game.runnerY)
            }
            return top
        }
        assertTrue(highest(2) < highest(1) - 40f)
        assertEquals(highest(2), highest(3), 0.01f)
    }

    @Test
    fun `the jump clears a log`() {
        val top = -30f
        val game = RunnerGame(GameLevel.Medium, Random(1))
        game.jump()
        var over = 0
        repeat(60) {
            game.step(FRAME)
            if (game.runnerY + RunnerGame.SIZE < top) over++
        }
        assertTrue("$over frames", over > 30)
    }

    @Test
    fun `it speeds up to the level's limit`() {
        val game = RunnerGame(GameLevel.Hard, Random(4))
        assertEquals(275f, game.speed)
        // Jumping all the time keeps the round going for a while.
        game.play(20f) { if (game.onGround) game.jump() }
        assertTrue(game.speed in 275f..440f)
    }

    @Test
    fun `the same seed gives about the same score at 30, 60 and 120 frames a second`() {
        val scores = listOf(30, 60, 120).map { fps ->
            val game = RunnerGame(GameLevel.Easy, Random(7))
            repeat(fps * 10) { game.step(1f / fps) }
            game.distance
        }
        assertEquals(scores[1], scores[0], 1f)
        assertEquals(scores[1], scores[2], 1f)
    }
}

class GermGameTest {
    @Test
    fun `cleaning germs scores by kind`() {
        val game = GermGame(GameLevel.Medium, Random(3))
        var expected = 0
        game.play(60f) {
            for (tooth in 0 until GermGame.TEETH) {
                if (!game.canTap(tooth)) continue
                expected += game.tap(tooth)!!.points
                assertNull("one germ, one score", game.tap(tooth))
            }
        }
        assertTrue(game.over && game.cleared)
        assertTrue(expected > 100)
        assertEquals(expected, game.score)
    }

    @Test
    fun `the round takes as long as the web's`() {
        for ((level, seconds) in mapOf(GameLevel.Easy to 40f, GameLevel.Medium to 30f, GameLevel.Hard to 30f)) {
            val game = GermGame(level, Random(1))
            game.play(seconds - 0.5f)
            assertFalse(game.over)
            game.play(1f)
            assertTrue(game.over)
            assertFalse("nothing was cleaned", game.cleared)
        }
    }

    @Test
    fun `a miss ends the streak, but not on easy`() {
        for (level in GameLevel.entries) {
            val game = GermGame(level, Random(5))
            while ((0 until 6).none { game.canTap(it) }) game.step(FRAME)
            game.tap((0 until 6).first { game.canTap(it) })
            game.tap((0 until 6).first { game.germs[it] == null })
            assertEquals(if (level == GameLevel.Easy) 1 else 0, game.streak)
        }
    }
}

class MazeGameTest {
    @Test
    fun `every maze can be solved, and has its stars`() {
        val stars = mapOf(GameLevel.Easy to 4, GameLevel.Medium to 7, GameLevel.Hard to 9)
        for (level in GameLevel.entries) repeat(200) { seed ->
            val game = MazeGame(level, Random(seed))
            assertEquals(0, game.way.first())
            assertEquals(game.goal, game.way.last())
            assertEquals(stars[level], game.stars.count { it })
            assertTrue(game.stars.indices.none { game.stars[it] && game.walls[it] })
            for (cell in game.way.drop(1)) game.moveToward(cell)
            assertTrue(game.over && game.cleared)
            assertTrue(game.score >= 150 && (game.score - 150) % 30 == 0)
        }
    }

    @Test
    fun `walls and edges stop the hero`() {
        val game = MazeGame(GameLevel.Medium, Random(1))
        game.moveBy(-1, 0)
        game.moveBy(0, -1)
        assertEquals(0, game.at)
        game.moveBy(1, 0)
        assertEquals(if (game.walls[1]) 0 else 1, game.at)
    }

    @Test
    fun `a new level is a new maze, and the score stays`() {
        val game = MazeGame(GameLevel.Easy, Random(1))
        for (cell in game.way.drop(1).dropLast(1)) game.moveToward(cell)
        val score = game.score
        game.changeLevel(GameLevel.Hard)
        assertEquals(11 * 9, game.walls.size)
        assertEquals(0, game.at)
        assertEquals(score, game.score)
    }
}

class CannonGameTest {
    private val none = CannonGame.NONE

    private fun CannonGame.setUp(vararg cells: Pair<Int, Int>) {
        field.fill(none)
        for ((cell, color) in cells) field[cell] = color
    }

    private fun CannonGame.shootAt(cell: Int) {
        aimToward(CannonGame.centerX(cell), CannonGame.centerY(cell))
        shoot()
        repeat(200) { if (flying != none) step(FRAME) }
        assertEquals(none, flying)
    }

    /** Shoots until the loaded bubble has [color], without touching the field. */
    private fun CannonGame.load(color: Int) {
        val keep = field.copyOf()
        while (loaded != color) {
            shootAt(3)
            keep.copyInto(field)
        }
    }

    @Test
    fun `the field starts with the level's rows`() {
        for ((level, rows) in mapOf(GameLevel.Easy to 3, GameLevel.Medium to 4, GameLevel.Hard to 5)) {
            val game = CannonGame(level, Random(1))
            val cells = (0 until rows).sumOf { if (it % 2 == 1) 7L else 8L }.toInt()
            assertEquals(cells, game.field.count { it != none })
        }
    }

    @Test
    fun `three of a color pop, and what hung below falls`() {
        val game = CannonGame(GameLevel.Easy, Random(2))
        // Two of color 0 at the top left, one of color 1 hanging under them, and one far away.
        game.setUp(0 to 0, 1 to 0, 8 to 1, 7 to 2)
        game.load(0)
        val before = game.score
        game.shootAt(2)
        assertEquals(listOf(7), game.field.indices.filter { game.field[it] != none })
        assertTrue("45 for three, 10 for the streak, 25 for the one that fell", game.score - before == 80)
    }

    @Test
    fun `clearing everything wins 200 more`() {
        val game = CannonGame(GameLevel.Easy, Random(2))
        game.setUp(3 to 0, 4 to 0, 7 to 1)
        game.load(0)
        game.setUp(3 to 0, 4 to 0)
        val before = game.score
        game.shootAt(5)
        assertTrue(game.over && game.cleared)
        assertTrue(game.score - before >= 245)
    }

    @Test
    fun `misses bring a new row, except on easy`() {
        for ((level, misses) in mapOf(GameLevel.Easy to null, GameLevel.Medium to 5, GameLevel.Hard to 3)) {
            val game = CannonGame(level, Random(3))
            repeat(misses ?: 8) { shot ->
                game.field.fill(none)
                game.shootAt(3)
                if (shot + 1 != misses) assertEquals("shot $shot", 1, game.field.count { it != none })
            }
            if (misses != null) assertEquals("a row of 8, and the bubble", 9, game.field.count { it != none })
        }
    }

    @Test
    fun `aiming stays upward, also when a finger is below the cannon`() {
        val game = CannonGame(GameLevel.Medium, Random(1))
        game.aimToward(0f, CannonGame.CANNON_Y + 40f)
        assertEquals(-0.9f * Math.PI.toFloat(), game.aim, 0.001f)
        game.aimToward(CannonGame.WIDTH, CannonGame.CANNON_Y + 40f)
        assertEquals(-0.1f * Math.PI.toFloat(), game.aim, 0.001f)
    }

    @Test
    fun `long random play never breaks`() {
        repeat(60) { seed ->
            val random = Random(seed)
            val game = CannonGame(GameLevel.entries[seed % 3], random)
            repeat(150) {
                if (game.over) return@repeat
                game.turnBy(random.nextFloat() * 2f - 1f)
                game.shoot()
                repeat(120) { game.step(FRAME) }
            }
            for (i in game.field.indices) {
                if (!CannonGame.isCell(i / 8, i % 8)) assertEquals(none, game.field[i])
            }
        }
    }
}
