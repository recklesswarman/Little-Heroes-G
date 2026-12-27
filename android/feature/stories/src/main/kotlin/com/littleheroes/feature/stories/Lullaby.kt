package com.littleheroes.feature.stories

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.PI
import kotlin.math.min
import kotlin.math.sin

/** Soft music that goes round until it is stopped. */
internal fun interface Lullaby {
    /** Plays until it is cancelled, softer while [isQuiet]. */
    suspend fun play(isQuiet: StateFlow<Boolean>)
}

/** For tests, which have no speaker. */
internal val LocalLullaby = staticCompositionLocalOf<Lullaby> { HummedLullaby }

internal class LullabyModel(private val lullaby: Lullaby) : ViewModel() {
    val isOn = MutableStateFlow(false)

    /** Someone reads. */
    val isQuiet = MutableStateFlow(false)
    private var job: Job? = null

    fun toggle() {
        if (isOn.value) return stop()
        isOn.value = true
        job = viewModelScope.launch { lullaby.play(isQuiet) }
    }

    fun stop() {
        job?.cancel()
        isOn.value = false
    }
}

private object HummedLullaby : Lullaby {
    override suspend fun play(isQuiet: StateFlow<Boolean>) {
        val sound = withContext(Dispatchers.Default) { lullabySound() }
        val track = AudioTrack.Builder()
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
            .setAudioFormat(
                AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(LULLABY_RATE).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build(),
            )
            .setBufferSizeInBytes(sound.size * Short.SIZE_BYTES)
            .setTransferMode(AudioTrack.MODE_STATIC)
            .build()
        try {
            track.write(sound, 0, sound.size)
            track.setLoopPoints(0, sound.size, -1)
            var volume = if (isQuiet.value) QUIET else 1f
            track.setVolume(volume)
            track.play()
            isQuiet.collectLatest { quiet ->
                // In small steps, as on the web, so nobody is startled.
                val goal = if (quiet) QUIET else 1f
                val step = (goal - volume) / STEPS
                repeat(STEPS) {
                    volume += step
                    track.setVolume(volume.coerceIn(0f, 1f))
                    delay(STEP_MS)
                }
            }
        } finally {
            track.release()
        }
    }
}

private const val QUIET = 0.15f
private const val STEPS = 20
private const val STEP_MS = 50L

internal const val LULLABY_RATE = 22_050
private const val NOTE_SECONDS = 1.15
private const val FADE_IN = 0.22
private const val HOLD = 1.0
private const val FADE_OUT = 0.6

/** The web's own tune (`startLullaby` in src/audio/sfx.js). */
private val tune = listOf(261.63, 329.63, 392.0, 440.0, 392.0, 329.63, 293.66, 261.63, 329.63, 392.0, 523.25, 493.88, 440.0, 392.0, 329.63, 261.63)

/**
 * One round of the tune, hummed: every note swells and fades and runs into the next. The web strikes
 * them like a music box, but the tablet app has no bells or chimes.
 */
internal fun lullabySound(): ShortArray {
    val noteFrames = (NOTE_SECONDS * LULLABY_RATE).toInt()
    val round = FloatArray(noteFrames * tune.size)
    tune.forEachIndexed { index, pitch ->
        repeat(((HOLD + FADE_OUT) * LULLABY_RATE).toInt()) { frame ->
            val time = frame.toDouble() / LULLABY_RATE
            val loudness = min(1.0, time / FADE_IN) * min(1.0, (HOLD + FADE_OUT - time) / FADE_OUT)
            val angle = 2 * PI * pitch * time
            val wave = sin(angle) + 0.35 * sin(angle / 2) + 0.12 * sin(2 * angle)
            // The last note fades into the first one of the next round.
            round[(index * noteFrames + frame) % round.size] += (0.16 * loudness * wave).toFloat()
        }
    }
    return ShortArray(round.size) { (round[it].coerceIn(-1f, 1f) * Short.MAX_VALUE).toInt().toShort() }
}
