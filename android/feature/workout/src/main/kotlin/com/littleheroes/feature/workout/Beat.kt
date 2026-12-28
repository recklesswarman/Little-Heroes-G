package com.littleheroes.feature.workout

import com.littleheroes.core.sound.RATE
import kotlin.math.PI
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin

/** Eight steps of drums, bass and a light tune, to play over and over: startWorkoutBeat on the web. */
internal fun workoutBeat(beatsPerMinute: Int): ShortArray {
    val step = RATE * 60 / (beatsPerMinute * 2)
    val out = FloatArray(step * STEPS)
    fun add(at: Int, seconds: Double, sound: (Double) -> Double) {
        for (i in 0 until (seconds * RATE).toInt()) out[(at * step + i) % out.size] += sound(i.toDouble() / RATE).toFloat()
    }
    for (n in 0 until STEPS) {
        if (n % 4 == 0) {
            val kick = Tone(145.0, 36.0, 0.09)
            add(n, 0.1) { sin(kick.next(it)) * fade(it, 0.24, 0.01, 0.1) }
        }
        if (n % 4 == 2) {
            val snare = Tone(240.0, 55.0, 0.07)
            val thin = Filter(900.0, isHigh = true)
            add(n, 0.08) { thin.next(asin(sin(snare.next(it))) * 2 / PI) * fade(it, 0.14, 0.01, 0.08) }
        }
        val bass = Tone(BASS[n])
        val warm = Filter(450.0, isHigh = false)
        add(n, 0.11) { t -> warm.next(bass.next(t).let { it / PI % 2 - 1 }) * fade(t, 0.12, 0.01, 0.11) }
        if (n % 2 == 1) {
            val lead = Tone(TUNE[n])
            add(n, 0.09) { sin(lead.next(it)) * fade(it, 0.07, 0.001, 0.09) }
        }
    }
    return ShortArray(out.size) { (out[it].coerceIn(-1f, 1f) * Short.MAX_VALUE).toInt().toShort() }
}

private const val STEPS = 8
private val BASS = doubleArrayOf(110.0, 110.0, 130.81, 146.83, 110.0, 110.0, 164.81, 146.83)
private val TUNE = doubleArrayOf(440.0, 523.25, 587.33, 659.25, 523.25, 587.33, 659.25, 783.99)

/** From one loudness to another in [seconds], the way ears hear it. */
private fun fade(t: Double, from: Double, to: Double, seconds: Double) = from * (to / from).pow((t / seconds).coerceAtMost(1.0))

/** A pitch that can slide. Gives the angle of the wave. */
private class Tone(private val from: Double, private val to: Double = from, private val seconds: Double = 1.0) {
    private var angle = 0.0
    fun next(t: Double): Double = angle.also { angle += 2 * PI * fade(t, from, to, seconds) / RATE }
}

/** Keeps what is above or below a pitch (the Audio EQ Cookbook's filter, as browsers use). */
private class Filter(hertz: Double, isHigh: Boolean) {
    private val w = 2 * PI * hertz / RATE
    private val alpha = sin(w) / 2 / 10.0.pow(1.0 / 20)
    private val side = (if (isHigh) 1 + cos(w) else 1 - cos(w)) / 2
    private val middle = if (isHigh) -2 * side else 2 * side
    private var x1 = 0.0
    private var x2 = 0.0
    private var y1 = 0.0
    private var y2 = 0.0

    fun next(x: Double): Double {
        val y = (side * x + middle * x1 + side * x2 + 2 * cos(w) * y1 - (1 - alpha) * y2) / (1 + alpha)
        x2 = x1
        x1 = x
        y2 = y1
        y1 = y
        return y
    }
}
