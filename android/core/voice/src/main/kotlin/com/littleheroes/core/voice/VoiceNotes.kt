package com.littleheroes.core.voice

import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.MAX_VOICE_SECONDS
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.io.IOException
import java.util.UUID

/** A recording that wasn't sent yet. Trying to send it again uses the same [id], so it never arrives twice. */
class VoiceNote(val id: String, val audio: ByteArray, val seconds: Int)

enum class VoiceProblem {
    /** The microphone may not be used. */
    NotAllowed,

    /** Nothing was recorded. */
    NotRecorded,

    /** The recording isn't here: no connection, or it was deleted. */
    NotLoaded,
}

data class VoiceState(
    /** Seconds so far. Null when the microphone is off. */
    val recording: Int? = null,
    val note: VoiceNote? = null,
    /** What is being fetched or played: the ID of a message or of the [note]. */
    val loading: String? = null,
    val playing: String? = null,
    val problem: VoiceProblem? = null,
)

/**
 * Recording a voice message, hearing it, and hearing the messages that came in. One thing at a time:
 * the microphone never records what the speaker plays. Call [leave] when the screen goes away.
 */
class VoiceNotes(private val tools: VoiceTools, private val scope: CoroutineScope) {
    private val current = MutableStateFlow(VoiceState())
    val state: StateFlow<VoiceState> = current.asStateFlow()

    val isAllowed get() = tools.recorder.isAllowed
    private var recording: Job? = null
    private var playing: Job? = null

    /** The last few, so that hearing one again needs no connection. */
    private val heard = object : LinkedHashMap<String, ByteArray>() {
        override fun removeEldestEntry(eldest: Map.Entry<String, ByteArray>) = size > 5
    }

    fun refused() = current.update { it.copy(problem = VoiceProblem.NotAllowed) }

    /** Replaces the note, if there is one. */
    fun record() {
        if (current.value.recording != null) return
        silence()
        if (!isAllowed) return refused()
        try {
            tools.recorder.start()
        } catch (_: IOException) {
            current.value = VoiceState(note = current.value.note, problem = VoiceProblem.NotRecorded)
            return
        }
        current.value = VoiceState(recording = 0)
        recording = scope.launch {
            for (second in 1..MAX_VOICE_SECONDS) {
                delay(1000)
                current.update { it.copy(recording = second) }
            }
            finish()
        }
    }

    /** Stops the microphone and keeps what was said. */
    fun finish() {
        val seconds = current.value.recording ?: return
        val audio = tools.recorder.stop()
        current.value = if (audio == null) {
            VoiceState(problem = VoiceProblem.NotRecorded)
        } else {
            VoiceState(note = VoiceNote(UUID.randomUUID().toString(), audio, seconds.coerceAtLeast(1)))
        }
        recording?.cancel()
    }

    /** Forgets the recording, finished or not. */
    fun drop() {
        recording?.cancel()
        if (current.value.recording != null) tools.recorder.cancel()
        silence()
        current.value = VoiceState()
    }

    fun toggleNote() {
        val note = current.value.note ?: return
        toggle(note.id, { note.audio })
    }

    /** Plays it, or stops it when it is playing. [onHeard] is called when the sound starts. */
    fun toggle(id: String, load: suspend () -> ByteArray, onHeard: () -> Unit = {}) {
        if (current.value.recording != null) return
        val wasOn = current.value.playing == id || current.value.loading == id
        silence()
        current.update { it.copy(problem = null) }
        if (wasOn) return
        current.update { it.copy(loading = id) }
        playing = scope.launch {
            val audio = try {
                heard[id] ?: load().also { heard[id] = it }
            } catch (_: HeroException) {
                current.update { it.copy(loading = null, problem = VoiceProblem.NotLoaded) }
                return@launch
            }
            val played = tools.player.play(audio) {
                current.update { it.copy(loading = null, playing = id) }
                onHeard()
            }
            current.update { it.copy(loading = null, playing = null, problem = if (played) null else VoiceProblem.NotLoaded) }
        }
    }

    /** Stops what is playing. */
    fun silence() {
        playing?.cancel()
        current.update { it.copy(loading = null, playing = null) }
    }

    fun forgetProblem() = current.update { it.copy(problem = null) }

    /** The screen went away. The microphone never stays on, and what was said so far is kept. */
    fun leave() {
        finish()
        silence()
    }
}
