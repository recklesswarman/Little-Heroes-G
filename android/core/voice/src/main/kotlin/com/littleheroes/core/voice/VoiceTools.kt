package com.littleheroes.core.voice

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.MediaRecorder
import com.littleheroes.core.data.MAX_VOICE_SECONDS
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import kotlin.coroutines.resume

/** Records one voice message at a time. Main thread only. */
interface VoiceRecorder {
    val isAllowed: Boolean

    /** The microphone is on from here until [stop] or [cancel]. Throws [IOException] when it can't be used. */
    fun start()

    /** The recording as AAC, or null when there is nothing in it. */
    fun stop(): ByteArray?

    /** Turns the microphone off and forgets what was said. */
    fun cancel()
}

/** Plays a recording. */
interface VoicePlayer {
    /** Returns when it is over: false when it can't be played. Cancelling stops the sound. */
    suspend fun play(audio: ByteArray, onStart: () -> Unit): Boolean
}

/** The microphone and speaker of this device, or stand-ins in tests. */
class VoiceTools(val recorder: VoiceRecorder, val player: VoicePlayer) {
    companion object {
        fun of(context: Context) = VoiceTools(DeviceRecorder(context.applicationContext), DevicePlayer)
    }
}

/** Speech at 32 kbit/s, so 30 seconds are about 125 KB. */
private class DeviceRecorder(private val context: Context) : VoiceRecorder {
    private var recorder: MediaRecorder? = null

    /** Only exists while recording: the recorder can't write to memory. */
    private val file get() = File(context.cacheDir, "voice-message.aac")

    override val isAllowed get() = context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    override fun start() {
        cancel()
        val new = MediaRecorder(context)
        recorder = new
        try {
            new.setAudioSource(MediaRecorder.AudioSource.MIC)
            new.setOutputFormat(MediaRecorder.OutputFormat.AAC_ADTS)
            new.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            new.setAudioChannels(1)
            new.setAudioSamplingRate(16_000)
            new.setAudioEncodingBitRate(32_000)
            // The app stops it first. This is in case the app is held up.
            new.setMaxDuration(MAX_VOICE_SECONDS * 1000 + 500)
            new.setOutputFile(file)
            new.prepare()
            new.start()
        } catch (e: IOException) {
            cancel()
            throw e
        } catch (e: RuntimeException) { // Another app has the microphone, or a parent switched it off.
            cancel()
            throw IOException(e)
        }
    }

    override fun stop(): ByteArray? {
        val old = recorder ?: return null
        return try {
            old.stop()
            file.readBytes().takeIf { it.isNotEmpty() }
        } catch (_: RuntimeException) { // Stopped before anything was recorded.
            null
        } catch (_: IOException) {
            null
        } finally {
            cancel()
        }
    }

    override fun cancel() {
        recorder?.release()
        recorder = null
        file.delete()
    }
}

private object DevicePlayer : VoicePlayer {
    private val speech = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()

    override suspend fun play(audio: ByteArray, onStart: () -> Unit): Boolean = withContext(Dispatchers.Main) {
        val player = MediaPlayer()
        try {
            suspendCancellableCoroutine { waiting ->
                // At once, so that the microphone can go on right after.
                waiting.invokeOnCancellation { player.release() }
                player.setAudioAttributes(speech)
                player.setOnPreparedListener {
                    it.start()
                    onStart()
                }
                player.setOnCompletionListener { if (waiting.isActive) waiting.resume(true) }
                player.setOnErrorListener { _, _, _ ->
                    if (waiting.isActive) waiting.resume(false)
                    true
                }
                player.setDataSource(InMemory(audio))
                player.prepareAsync()
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: IOException) {
            false
        } catch (_: IllegalStateException) {
            false
        } finally {
            player.release()
        }
    }
}
