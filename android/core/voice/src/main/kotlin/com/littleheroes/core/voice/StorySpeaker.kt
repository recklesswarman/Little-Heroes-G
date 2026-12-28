package com.littleheroes.core.voice

import android.content.Context
import android.media.AudioAttributes
import android.media.MediaDataSource
import android.media.MediaPlayer
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import com.littleheroes.core.contract.StoryVoice
import com.littleheroes.core.data.SAMPLE_PATIENCE
import com.littleheroes.core.data.StoryReadingRepository
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.io.IOException
import java.util.Locale
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.time.Duration

/** Neither a recording nor a voice on this device. */
class NoVoiceException : Exception()

/** Reads text in a pet's voice. */
interface StorySpeaker {
    /** Returns when it has been read. Cancelling stops the sound. Throws [NoVoiceException]. */
    suspend fun read(text: String, voice: StoryVoice)
}

/** As on the web: the family Pi's recording when it is ready soon enough, and otherwise the device's own voice. */
class AndroidStorySpeaker(
    context: Context,
    private val readings: StoryReadingRepository,
    /** How long to wait for the recording before the device reads. */
    private val patience: Duration = SAMPLE_PATIENCE,
) : StorySpeaker {
    private val app = context.applicationContext

    override suspend fun read(text: String, voice: StoryVoice) {
        val recording = readings.recording(text, voice, patience)
        withContext(Dispatchers.Main) {
            if (recording == null || !play(recording)) speak(text, voice)
        }
    }

    /** False when the recording can't be played. */
    private suspend fun play(recording: ByteArray): Boolean {
        val player = MediaPlayer()
        return try {
            suspendCancellableCoroutine { waiting ->
                player.setAudioAttributes(sound)
                player.setOnPreparedListener { it.start() }
                player.setOnCompletionListener { if (waiting.isActive) waiting.resume(true) }
                player.setOnErrorListener { _, _, _ ->
                    if (waiting.isActive) waiting.resume(false)
                    true
                }
                player.setDataSource(InMemory(recording))
                player.prepareAsync()
            }
        } catch (_: IOException) {
            false
        } catch (_: IllegalStateException) {
            false
        } finally {
            player.release()
        }
    }

    private suspend fun speak(text: String, voice: StoryVoice) {
        val ready = CompletableDeferred<Boolean>()
        val engine = TextToSpeech(app) { status -> ready.complete(status == TextToSpeech.SUCCESS) }
        try {
            if (!ready.await()) throw NoVoiceException()
            // Stories are written in English.
            if (engine.setLanguage(Locale.US) < TextToSpeech.LANG_AVAILABLE) throw NoVoiceException()
            engine.setAudioAttributes(sound)
            engine.setPitch(voice.pitch)
            engine.setSpeechRate(voice.rate)
            suspendCancellableCoroutine { waiting ->
                engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) = Unit
                    override fun onDone(utteranceId: String?) {
                        if (waiting.isActive) waiting.resume(Unit)
                    }

                    @Deprecated("Android still calls it on some devices")
                    override fun onError(utteranceId: String?) {
                        if (waiting.isActive) waiting.resumeWithException(NoVoiceException())
                    }

                    override fun onError(utteranceId: String?, errorCode: Int) {
                        if (waiting.isActive) waiting.resumeWithException(NoVoiceException())
                    }
                })
                if (engine.speak(text, TextToSpeech.QUEUE_FLUSH, Bundle(), "story") != TextToSpeech.SUCCESS) {
                    waiting.resumeWithException(NoVoiceException())
                }
            }
        } finally {
            engine.stop()
            engine.shutdown()
        }
    }

    /** Kids' words never touch the disk. */
    private class InMemory(private val bytes: ByteArray) : MediaDataSource() {
        override fun getSize() = bytes.size.toLong()
        override fun close() = Unit
        override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
            if (position >= bytes.size) return -1
            val count = minOf(size.toLong(), bytes.size - position).toInt()
            bytes.copyInto(buffer, offset, position.toInt(), position.toInt() + count)
            return count
        }
    }

    private companion object {
        val sound: AudioAttributes = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    }
}
