package com.littleheroes.feature.brushing

import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.contract.MotionRules
import org.junit.Assert.assertEquals
import org.junit.Test

class BrushWatchTest {
    private var time = 50_000L
    private var seconds = 120
    private val watch = BrushWatch { time }
    private var isLight = false

    private fun picture(value: Int) = ByteArray(MotionRules.WIDTH * MotionRules.HEIGHT * 3) { value.toByte() }

    /** What the watch says after each second, with ten pictures in it. */
    private fun go(count: Int, isBrushing: Boolean) = List(count) {
        repeat(10) {
            time += 100
            if (isBrushing) isLight = !isLight
            watch.see(picture(if (isLight) 200 else 20), "medium")
        }
        watch.check(--seconds, 120)
    }

    private fun List<Boolean?>.second(what: Boolean) = indexOf(what) + 1

    @Test
    fun `whoever brushes never stops`() {
        watch.start(LearningLevel.Hard)
        assertEquals(setOf(null), go(119, isBrushing = true).toSet())
        assertEquals(4, watch.cleanQuarters)
    }

    @Test
    fun `stops only after a while and goes on by itself`() {
        watch.start(LearningLevel.Medium)
        val first = go(60, isBrushing = false)
        assertEquals("a good start gets eight seconds", 8, first.second(false))
        assertEquals("a stop lasts nine", 17, first.second(true))
        assertEquals("then it waits 1.6 times as long", 25, first.withIndex().first { it.index > 17 && it.value == false }.index + 1)
        assertEquals(2, watch.cleanQuarters)
    }

    @Test
    fun `easy waits longer`() {
        watch.start(LearningLevel.Easy)
        go(20, isBrushing = true)
        // The brush still counts for a moment after it stops.
        assertEquals(8, go(12, isBrushing = false).second(false))
        assertEquals(1, go(1, isBrushing = true).second(true))
    }

    @Test
    fun `the last seconds are left alone`() {
        watch.start(LearningLevel.Medium)
        go(114, isBrushing = true)
        assertEquals(setOf(null), go(5, isBrushing = false).toSet())
    }

    @Test
    fun `a pause ends a stop`() {
        watch.start(LearningLevel.Medium)
        go(10, isBrushing = false)
        assertEquals(true, watch.hold())
        assertEquals(false, watch.hold())
        assertEquals(5, go(6, isBrushing = false).second(false))
    }

    @Test
    fun `each quarter counts once`() {
        assertEquals(listOf(0, 1, 2, 3, 4), listOf(0.8f, 0.7f, 0.4f, 0.2f, 0.05f).map(::quarter))
        watch.start(LearningLevel.Medium)
        // Two stops in the first quarter, and by the last one it waits too long for another.
        assertEquals(4, go(120, isBrushing = false).count { it == false })
        assertEquals(1, watch.cleanQuarters)
    }
}
