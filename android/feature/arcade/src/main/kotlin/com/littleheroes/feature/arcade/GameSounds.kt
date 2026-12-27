package com.littleheroes.feature.arcade

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import com.littleheroes.feature.arcade.game.GameCue
import com.littleheroes.feature.arcade.game.PlayColor
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.sin

/**
 * Soft pops, whooshes and drum beats, worked out on the tablet. Nothing rings: the family asked
 * for no bells and no chimes. A tablet that can't play them just stays quiet.
 */
internal class GameSounds {
    private val ready = mutableMapOf<Any, AudioTrack?>()
    private var music: AudioTrack? = null

    fun play(cue: GameCue) = play(cue) { Tones.of(cue) }

    fun note(pad: PlayColor) = play(pad) { Tones.of(pad) }

    private fun play(key: Any, make: () -> ShortArray) {
        val track = ready.getOrPut(key) { track(make()) } ?: return
        // From the start again, also when it is still sounding.
        track.pause()
        track.reloadStaticData()
        track.play()
    }

    fun startMusic(beatsAMinute: Int) {
        stopMusic()
        val beat = Tones.music(beatsAMinute)
        music = track(beat)?.also {
            it.setLoopPoints(0, beat.size, -1)
            it.play()
        }
    }

    fun stopMusic() {
        music?.release()
        music = null
    }

    fun close() {
        stopMusic()
        ready.values.forEach { it?.release() }
        ready.clear()
    }

    private fun track(samples: ShortArray): AudioTrack? = try {
        AudioTrack.Builder()
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_GAME).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
            .setAudioFormat(
                AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(Tones.RATE).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build(),
            )
            .setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(samples.size * 2).build()
            .also { it.write(samples, 0, samples.size) }.takeIf { it.state == AudioTrack.STATE_INITIALIZED }
    } catch (_: UnsupportedOperationException) {
        null
    }
}

/** The sounds as plain numbers. */
internal object Tones {
    const val RATE = 22_050

    fun of(cue: GameCue): ShortArray = when (cue) {
        GameCue.Jump -> slide(260f, 420f, 0.12f)
        GameCue.HighJump -> slide(320f, 620f, 0.16f)
        GameCue.Catch -> slide(420f, 640f, 0.09f)
        GameCue.Bump -> slide(170f, 80f, 0.2f)
        GameCue.Pop -> slide(520f, 200f, 0.08f)
        GameCue.BigPop -> slide(620f, 160f, 0.2f)
        GameCue.Miss -> slide(200f, 160f, 0.08f, loud = 0.25f)
        GameCue.Turn -> slide(300f, 260f, 0.05f, loud = 0.25f)
        GameCue.Win -> slide(260f, 390f, 0.14f) + slide(330f, 520f, 0.22f)
        GameCue.End -> slide(300f, 200f, 0.25f)
    }

    /** Echo Match needs four notes that are easy to tell apart. They are low and end softly. */
    fun of(pad: PlayColor): ShortArray = when (pad) {
        PlayColor.Red -> slide(196f, 196f, 0.32f)
        PlayColor.Blue -> slide(262f, 262f, 0.32f)
        PlayColor.Yellow -> slide(330f, 330f, 0.32f)
        else -> slide(392f, 392f, 0.32f)
    }

    /** Eight beats of drum and bass that can go round and round. */
    fun music(beatsAMinute: Int): ShortArray {
        val beat = RATE * 60 / beatsAMinute
        val out = FloatArray(beat * 8)
        // Bedtime has no drum, only a slow hum.
        val isCalm = beatsAMinute < 90
        val bass = floatArrayOf(98f, 98f, 131f, 131f, 110f, 110f, 147f, 147f)
        for (i in 0 until 8) {
            if (!isCalm) mix(out, i * beat, slide(150f, 48f, 0.16f, loud = 0.5f))
            if (!isCalm) mix(out, i * beat + beat / 2, slide(bass[i] * 2, bass[i] * 2, 0.12f, loud = 0.2f))
            mix(out, i * beat, slide(bass[i], bass[i], if (isCalm) 0.8f else 0.26f, loud = 0.3f))
        }
        return ShortArray(out.size) { out[it].coerceIn(-1f, 1f).times(Short.MAX_VALUE).toInt().toShort() }
    }

    private fun mix(out: FloatArray, from: Int, sound: ShortArray) {
        for (i in sound.indices) if (from + i < out.size) out[from + i] += sound[i] / Short.MAX_VALUE.toFloat()
    }

    /** One soft tone that moves from one pitch to another and fades away. */
    private fun slide(from: Float, to: Float, seconds: Float, loud: Float = 0.45f): ShortArray {
        val count = (RATE * seconds).toInt()
        var phase = 0.0
        return ShortArray(count) { i ->
            val part = i / count.toFloat()
            phase += 2 * PI * (from + (to - from) * part) / RATE
            // Starts and ends at nothing, or it would click.
            val start = (i / (RATE * 0.004f)).coerceAtMost(1f)
            val end = ((count - i) / (RATE * 0.01f)).coerceAtMost(1f)
            (sin(phase) * loud * start * end * exp(-2.2 * part) * Short.MAX_VALUE).toInt().toShort()
        }
    }
}
