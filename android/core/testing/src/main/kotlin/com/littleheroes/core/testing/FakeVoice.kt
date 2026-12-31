package com.littleheroes.core.testing

import com.littleheroes.core.voice.VoicePlayer
import com.littleheroes.core.voice.VoiceRecorder
import com.littleheroes.core.voice.VoiceTools
import kotlinx.coroutines.CancellableContinuation
import kotlinx.coroutines.suspendCancellableCoroutine
import java.io.IOException
import kotlin.coroutines.resume

/** A microphone that hears [sound], and a speaker that plays until [end]. */
class FakeVoice : VoiceRecorder, VoicePlayer {
    override var isAllowed = true
    var sound: ByteArray? = ByteArray(40)
    var canStart = true
    var canPlay = true
    var isOn = false
        private set
    val played = mutableListOf<Int>()
    val isPlaying get() = playing != null
    private var playing: CancellableContinuation<Boolean>? = null

    val tools = VoiceTools(this, this)

    override fun start() {
        check(!isOn) { "The microphone is on already" }
        check(!isPlaying) { "It would record what the speaker plays" }
        if (!canStart) throw IOException()
        isOn = true
    }

    override fun stop(): ByteArray? {
        isOn = false
        return sound
    }

    override fun cancel() {
        isOn = false
    }

    override suspend fun play(audio: ByteArray, onStart: () -> Unit): Boolean {
        if (!canPlay) return false
        return suspendCancellableCoroutine { now ->
            playing = now
            now.invokeOnCancellation { if (playing === now) playing = null }
            played += audio.size
            onStart()
        }
    }

    fun end() {
        val now = playing
        playing = null
        now?.resume(true)
    }
}
