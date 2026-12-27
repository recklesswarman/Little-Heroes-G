package com.littleheroes.feature.arcade.game

import com.littleheroes.core.contract.LearningLevel
import com.sun.management.ThreadMXBean
import org.junit.Assert.assertTrue
import org.junit.Test
import java.lang.management.ManagementFactory
import kotlin.random.Random

/**
 * What one frame costs. Objects made in a game loop have to be cleaned up later, which is what
 * makes games stutter on a 4 GB tablet, so a frame may not make any.
 */
class GameLoopTest {
    private val threads = ManagementFactory.getThreadMXBean() as ThreadMXBean

    @Test
    fun `a frame makes no objects and takes a fraction of its time`() {
        val games = mapOf<String, (Int) -> BigGame>(
            "runner" to { RunnerGame(LearningLevel.Easy, Random(it)) },
            "germs" to { GermGame(LearningLevel.Hard, Random(it)) },
            "maze" to { MazeGame(LearningLevel.Hard, Random(it)) },
            "cannon" to { CannonGame(LearningLevel.Hard, Random(it)).apply { shoot() } },
        )
        for ((name, make) in games) {
            // Warm up, so that the measured frames run compiled code.
            repeat(300) { round -> make(round).let { game -> repeat(600) { game.step(1f / 60f) } } }
            val measured = List(20) { make(1000 + it) }
            val before = threads.getThreadAllocatedBytes(Thread.currentThread().threadId())
            val start = System.nanoTime()
            for (game in measured) for (frame in 0 until 600) game.step(1f / 60f)
            val micros = (System.nanoTime() - start) / 1_000.0 / 12_000
            val bytes = (threads.getThreadAllocatedBytes(Thread.currentThread().threadId()) - before) / 12_000.0
            println("$name: %.2f bytes and %.2f microseconds a frame".format(bytes, micros))
            assertTrue("$name makes $bytes bytes a frame", bytes < 16)
            // A frame lasts 11,000 at 90 a second, and a small tablet is perhaps 10 times slower than this.
            assertTrue("$name takes $micros microseconds a frame", micros < 100)
        }
    }
}
