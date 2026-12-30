package com.littleheroes.feature.arcade.game

import com.littleheroes.core.contract.LearningLevel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

class QuickGamesTest {
    private fun QuickGame.pass(seconds: Float) = repeat((seconds * 60).toInt()) { step(1f / 60f) }

    @Test
    fun `the clock waits for the first tap`() {
        val game = BerryGame(LearningLevel.Medium, Random(1))
        game.pass(100f)
        assertEquals(20, game.clock.seconds)
        game.pop(0)
        game.pass(19.5f)
        assertFalse(game.over)
        game.pass(1f)
        assertTrue(game.over && game.won)
    }

    @Test
    fun `berries pay half the score, and 10 at least`() {
        val game = BerryGame(LearningLevel.Hard, Random(1))
        assertEquals(7, game.berries.size)
        repeat(4) { game.pop(it) }
        assertEquals(60, game.score)
        assertEquals(QuickPrize(30, 25), game.prize)
        assertEquals("never two in one place", 7, game.berries.toSet().size)
        assertEquals(10, BerryGame(LearningLevel.Easy, Random(1)).prize.coins)
    }

    @Test
    fun `memory is won with all pairs`() {
        val game = MemoryGame(LearningLevel.Medium, listOf("a", "b", "c", "d", "e"), Random(1))
        assertEquals(8, game.cards.size)
        val pairs = game.cards.indices.groupBy { game.cards[it] }.values.toList()
        game.turn(pairs[0][0])
        game.turn(pairs[1][0])
        assertTrue(game.notAPair)
        game.turn(pairs[2][0])
        assertEquals("a third card waits", 2, game.up.size)
        game.pass(1f)
        assertTrue(game.up.isEmpty())
        for ((one, other) in pairs) {
            game.turn(one)
            game.turn(other)
        }
        assertTrue(game.won)
        assertEquals(QuickPrize(25, 25), game.prize)
    }

    @Test
    fun `memory works with fewer pets than the level wants`() {
        assertEquals(4, MemoryGame(LearningLevel.Hard, listOf("a", "b", "b"), Random(1)).cards.size)
    }

    @Test
    fun `disco counts only the called pad`() {
        val game = DiscoGame(LearningLevel.Medium, Random(1))
        game.hit((game.wanted + 1) % 3)
        assertEquals(0, game.hits)
        repeat(8) {
            val called = game.wanted
            game.hit(called)
            if (!game.over) assertTrue(called != game.wanted)
        }
        assertTrue(game.won)
    }

    @Test
    fun `disco without enough hits isn't won`() {
        val game = DiscoGame(LearningLevel.Hard, Random(1))
        game.hit(game.wanted)
        game.pass(23f)
        assertTrue(game.over)
        assertFalse(game.won)
    }

    @Test
    fun `color dash pays for each right color`() {
        val game = ColorGame(LearningLevel.Medium, Random(1))
        assertEquals(5, game.choices.size)
        repeat(3) { game.tap(game.wanted) }
        game.tap(game.choices.first { it != game.wanted })
        assertEquals(5, game.round)
        game.pass(4 * 5f + 1f)
        assertTrue(game.won)
        assertEquals(3, game.right)
        assertEquals(QuickPrize(30, 26), game.prize)
    }

    @Test
    fun `echo grows by one note until the level's longest tune`() {
        val game = EchoGame(LearningLevel.Easy, Random(1))
        val heard = mutableListOf<PlayColor>()
        game.onNote = { heard += it }
        game.listen()
        var rounds = 0
        while (!game.over) {
            heard.clear()
            while (game.turn != EchoGame.Turn.Play) game.pass(0.1f)
            assertEquals(game.tune, heard)
            game.tune.toList().forEach(game::press)
            rounds++
        }
        assertEquals(4, rounds)
        assertTrue(game.won)
        assertEquals(QuickPrize(35, 25), game.prize)
    }

    @Test
    fun `a wrong note ends echo, and presses while watching don't count`() {
        val game = EchoGame(LearningLevel.Medium, Random(1))
        game.listen()
        game.press(PlayColor.entries.first { it in game.pads && it != game.tune[0] })
        assertFalse(game.over)
        while (game.turn != EchoGame.Turn.Play) game.pass(0.1f)
        game.press(game.pads.first { it != game.tune[0] })
        assertTrue(game.over)
        assertFalse(game.won)
    }

    @Test
    fun `a dance goes through its moves and waits at the freeze`() {
        val dance = DanceRound(LearningLevel.Medium, listOf(false, true, false, false))
        fun pass(seconds: Float) = repeat((seconds * 60).toInt()) { dance.step(1f / 60f) }
        repeat(7) { dance.beat() }
        assertTrue(dance.superReady)
        dance.superMove()
        assertEquals(20, dance.groove)
        pass(18.5f)
        assertEquals(1, dance.move)
        pass(60f)
        assertEquals("it waits", 1, dance.move)
        dance.beat()
        assertEquals("frozen kids don't dance", 20, dance.groove)
        dance.unfreeze()
        pass(18.5f)
        dance.next()
        assertEquals(3, dance.move)
        dance.next()
        assertTrue(dance.over)
        assertEquals(1, dance.supers)
    }
}
