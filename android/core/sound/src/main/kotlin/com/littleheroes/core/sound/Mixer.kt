package com.littleheroes.core.sound

import java.util.concurrent.CopyOnWriteArrayList
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.sign
import kotlin.math.sqrt

/** Samples a second of everything here. Opus recordings always come out at this rate. */
const val RATE = 48_000

/** A sound in memory: one channel at [RATE]. */
class Recording(internal val samples: ShortArray) {
    val seconds get() = samples.size.toDouble() / RATE
}

/** One sound that is playing. */
class Playing internal constructor(
    private val samples: ShortArray,
    from: Int,
    private val to: Int,
    volume: Float,
    private val speed: Double,
    private val isLoop: Boolean,
    private var wait: Int,
) {
    private val from = from.coerceIn(0, samples.size)
    private var at = this.from.toDouble()
    private var loud = volume

    /** Glides there, so a change never clicks. */
    @Volatile var volume: Float = volume

    @Volatile internal var isStopping = false

    @Volatile var isOver = false
        internal set

    /** How loud the recording is right now, before [volume]: the root mean square, from 0 to 1. */
    @Volatile var loudness = 0.0
        private set

    internal fun addTo(out: FloatArray, count: Int) {
        var squares = 0.0
        mixInto(out, count) { squares += it * it }
        loudness = sqrt(squares / count)
    }

    private inline fun mixInto(out: FloatArray, count: Int, heard: (Double) -> Unit) {
        val end = min(to, samples.size)
        if (end <= from) isOver = true
        for (i in 0 until count) {
            if (isOver) return
            if (wait > 0) {
                if (isStopping) isOver = true
                wait--
                continue
            }
            val target = if (isStopping) 0f else volume
            loud += (target - loud).coerceIn(-GLIDE, GLIDE)
            if (isStopping && loud == 0f) {
                isOver = true
                return
            }
            val whole = at.toInt()
            val next = if (whole + 1 < end) whole + 1 else if (isLoop) from else whole
            val part = (at - whole).toFloat()
            val sample = (samples[whole] * (1 - part) + samples[next] * part) / Short.MAX_VALUE
            heard(sample.toDouble())
            out[i] += sample * loud
            at += speed
            if (at >= end) if (isLoop) at -= end - from else isOver = true
        }
    }

    private companion object {
        /** From silent to full in 5 ms. */
        const val GLIDE = 1f / (RATE / 200)
    }
}

/** Adds up any number of sounds. It knows nothing of Android, so it is tested as it is. */
class Mixer {
    private val playing = CopyOnWriteArrayList<Playing>()
    val isSilent get() = playing.isEmpty()

    /** [from] and [length] are in seconds; without them it plays the whole recording. [after] is the wait before it starts. */
    fun play(
        recording: Recording,
        from: Double = 0.0,
        length: Double = recording.seconds,
        volume: Float = 1f,
        speed: Double = 1.0,
        isLoop: Boolean = false,
        after: Double = 0.0,
    ): Playing {
        val sound = Playing(
            recording.samples, (from * RATE).toInt(), ((from + length) * RATE).toInt(), volume, speed, isLoop, (after * RATE).toInt(),
        )
        playing += sound
        return sound
    }

    fun stop(sound: Playing) {
        sound.isStopping = true
    }

    /** Overwrites [out] with what comes next. */
    fun mix(out: FloatArray) {
        out.fill(0f)
        for (sound in playing) sound.addTo(out, out.size)
        playing.removeIf { it.isOver }
        for (i in out.indices) out[i] = soften(out[i])
    }

    /** Untouched up to [KNEE], and then bent, so many sounds at once never crackle. */
    private fun soften(x: Float): Float {
        val over = abs(x) - KNEE
        return if (over <= 0) x else sign(x) * (KNEE + (1 - KNEE) * over / (over + 1 - KNEE))
    }

    private companion object {
        const val KNEE = 0.8f
    }
}
