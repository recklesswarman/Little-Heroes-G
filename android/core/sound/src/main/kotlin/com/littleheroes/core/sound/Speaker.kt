package com.littleheroes.core.sound

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.os.Process
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.IOException
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.thread
import kotlin.concurrent.withLock

/**
 * Plays parts of recordings, many at once and exactly on time, for screens where sound follows the
 * action. Make one for a screen and [close] it with the screen.
 */
class Speaker(context: Context) {
    private val assets = context.applicationContext.assets
    private val mixer = Mixer()
    private val lock = ReentrantLock()
    private val change = lock.newCondition()
    private var isClosed = false
    private var isPaused = false

    init {
        thread(name = "speaker", isDaemon = true) { run() }
    }

    /** Reads a sound file inside the app, such as `web/assets/workout/coach.webm`. */
    @Throws(IOException::class)
    suspend fun load(asset: String): Recording = withContext(Dispatchers.Default) {
        decode(assets.open(asset).use { it.readBytes() })
    }

    /** As [Mixer.play]. */
    fun play(
        recording: Recording,
        from: Double = 0.0,
        length: Double = recording.seconds,
        volume: Float = 1f,
        speed: Double = 1.0,
        isLoop: Boolean = false,
        after: Double = 0.0,
    ): Playing = lock.withLock {
        mixer.play(recording, from, length, volume, speed, isLoop, after).also { change.signalAll() }
    }

    fun stop(sound: Playing) = mixer.stop(sound)

    /** Holds every sound where it is, such as while the app is in the background. */
    fun pause() = lock.withLock { isPaused = true }

    fun resume() = lock.withLock {
        isPaused = false
        change.signalAll()
    }

    fun close() = lock.withLock {
        isClosed = true
        change.signalAll()
    }

    private fun run() {
        Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
        val track = newTrack() ?: return // No sound on this device; the screen works without.
        val block = FloatArray(BLOCK)
        try {
            while (true) {
                val (held, isIdle) = lock.withLock {
                    if (isClosed) return
                    isPaused to (isPaused || mixer.isSilent)
                }
                if (isIdle) {
                    // stop() still plays what was handed over, so the last word is whole.
                    if (held) track.pause() else track.stop()
                    lock.withLock { while (!isClosed && (isPaused || mixer.isSilent)) change.await() }
                    continue
                }
                if (track.playState != AudioTrack.PLAYSTATE_PLAYING) track.play()
                mixer.mix(block)
                if (track.write(block, 0, block.size, AudioTrack.WRITE_BLOCKING) < 0) return
            }
        } finally {
            track.release()
        }
    }

    private fun newTrack(): AudioTrack? = try {
        val format = AudioFormat.Builder().setSampleRate(RATE).setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build()
        val least = AudioTrack.getMinBufferSize(RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_FLOAT)
        AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_GAME).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build(),
            )
            .setAudioFormat(format)
            .setTransferMode(AudioTrack.MODE_STREAM)
            .setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
            .setBufferSizeInBytes(maxOf(least, BLOCK * Float.SIZE_BYTES * 4))
            .build()
    } catch (_: UnsupportedOperationException) {
        null
    }

    private companion object {
        /** 10 ms. */
        const val BLOCK = RATE / 100
    }
}
