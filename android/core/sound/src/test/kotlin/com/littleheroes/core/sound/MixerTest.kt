package com.littleheroes.core.sound

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

class MixerTest {
    private val mixer = Mixer()
    private fun flat(level: Double, count: Int = RATE) = Recording(ShortArray(count) { (level * Short.MAX_VALUE).toInt().toShort() })
    private fun next(count: Int) = FloatArray(count).also(mixer::mix)

    @Test
    fun `plays only the part asked for, and then falls silent`() {
        val steps = Recording(ShortArray(300) { ((it / 100 + 1) * 1000).toShort() })
        val second = mixer.play(steps, from = 100.0 / RATE, length = 100.0 / RATE)
        val out = next(150)
        assertTrue(out.take(100).all { abs(it * Short.MAX_VALUE - 2000) < 1 })
        assertTrue(out.drop(100).all { it == 0f })
        assertTrue(second.isOver && mixer.isSilent)
    }

    @Test
    fun `two lines follow each other to the sample`() {
        mixer.play(flat(0.1, 100))
        mixer.play(flat(0.2, 100), after = 100.0 / RATE)
        val out = next(200)
        assertEquals(0.1f, out[99], 0.001f)
        assertEquals(0.2f, out[100], 0.001f)
    }

    @Test
    fun `a loop goes on until it is stopped, without a click`() {
        val beat = mixer.play(flat(0.5, 64), isLoop = true)
        assertTrue(next(1000).all { it > 0.49f })
        mixer.stop(beat)
        val end = next(480)
        assertTrue(end.toList().zipWithNext().all { (a, b) -> abs(a - b) < 0.01f })
        assertEquals(0f, end.last())
        assertTrue(mixer.isSilent)
    }

    @Test
    fun `says how loud a recording is by itself`() {
        val voice = mixer.play(flat(0.5), volume = 0.1f)
        mixer.play(flat(0.2))
        next(480)
        assertEquals(0.5, voice.loudness, 0.01)
    }

    @Test
    fun `volume glides`() {
        val beat = mixer.play(flat(0.5), volume = 1f)
        next(10)
        beat.volume = 0.2f
        val out = next(480)
        assertTrue(out.toList().zipWithNext().all { (a, b) -> abs(a - b) < 0.01f })
        assertEquals(0.1f, out.last(), 0.002f)
    }

    @Test
    fun `half speed takes twice as long`() {
        mixer.play(flat(0.5, 100), speed = 0.5)
        next(150)
        assertFalse(mixer.isSilent)
        next(60)
        assertTrue(mixer.isSilent)
    }

    @Test
    fun `many loud sounds never go past full`() {
        repeat(12) { mixer.play(flat(0.9)) }
        assertTrue(next(100).all { it in 0.8f..1f })
    }

    @Test
    fun `a part outside the recording is silent`() {
        mixer.play(flat(0.5, 100), from = 5.0, length = 1.0)
        assertTrue(next(100).all { it == 0f })
        assertTrue(mixer.isSilent)
    }

    @Test
    fun `stereo becomes one channel`() {
        val samples = Samples()
        samples.add(shortArrayOf(100, 300, -50, 50), channels = 2)
        samples.add(shortArrayOf(7), channels = 1)
        assertArrayEquals(shortArrayOf(200, 0, 7), samples.all())
    }
}
