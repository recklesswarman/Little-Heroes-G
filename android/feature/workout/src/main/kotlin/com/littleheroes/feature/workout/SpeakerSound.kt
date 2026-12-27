package com.littleheroes.feature.workout

import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.littleheroes.core.sound.Playing
import com.littleheroes.core.sound.Recording
import com.littleheroes.core.sound.Speaker
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException

/** The recorded coaches and the beat. [speak] is the tablet's own voice, for when a recording can't play. */
internal class SpeakerSound(private val speaker: Speaker, private val scope: CoroutineScope, private val speak: (String) -> Unit) : WorkoutSound {
    private val files = mutableMapOf<String, Deferred<Recording?>>()
    private var talk: Job? = null
    private var words = emptyList<Playing>()
    private var talksUntil = 0L

    private var music: Playing? = null
    private var tempo: Int? = null
    private var start: Job? = null

    override val isTalking get() = talk?.isActive == true

    private var hasVoice by mutableStateOf(true)
    private var hasMusic by mutableStateOf(true)

    override var isVoiceOn
        get() = hasVoice
        set(value) {
            hasVoice = value
            if (!value) hush()
        }

    override var isMusicOn
        get() = hasMusic
        set(value) {
            hasMusic = value
            val now = tempo
            beat(null)
            beat(now)
        }

    override fun prepare(move: Move) {
        val wanted = listOf(COACH, "move-${move.index}", "move-${move.index + 1}")
        files.keys.retainAll(wanted.toSet())
        wanted.filter { it != "move-8" }.forEach(::file)
    }

    private fun file(name: String) = files.getOrPut(name) {
        scope.async {
            try {
                speaker.load("web/assets/workout/$name.webm")
            } catch (_: IOException) {
                null // The tablet's own voice says it instead.
            }
        }
    }

    override fun say(lines: List<Line>) {
        hush()
        if (!isVoiceOn || lines.isEmpty()) return
        talk = scope.launch {
            val recordings = lines.map { file(it.file).await() }
            if (null in recordings) {
                lines.mapNotNull { it.text }.joinToString(" ").takeIf { it.isNotEmpty() }?.let(speak)
                return@launch
            }
            var after = 0.0
            words = lines.zip(recordings) { line, recording ->
                speaker.play(recording!!, line.start, line.length, after = after).also { after += line.length + GAP }
            }
            music?.volume = UNDER_WORDS
            // The clock is for a tablet without a working speaker: the workout goes on.
            talksUntil = SystemClock.elapsedRealtime() + (after * 1000).toLong() + 1000
            while (words.any { !it.isOver } && SystemClock.elapsedRealtime() < talksUntil) delay(50)
            music?.volume = 1f
        }
    }

    private fun hush() {
        talk?.cancel()
        words.forEach(speaker::stop)
        words = emptyList()
        music?.volume = 1f
    }

    override fun beat(beatsPerMinute: Int?) {
        if (beatsPerMinute == tempo) return
        tempo = beatsPerMinute
        start?.cancel()
        music?.let(speaker::stop)
        music = null
        if (beatsPerMinute == null || !isMusicOn) return
        start = scope.launch {
            val loop = withContext(Dispatchers.Default) { Recording(workoutBeat(beatsPerMinute)) }
            music = speaker.play(loop, isLoop = true, volume = if (isTalking) UNDER_WORDS else 1f)
        }
    }

    private companion object {
        const val COACH = "coach"

        /** Between two lines, in seconds. */
        const val GAP = 0.12
        const val UNDER_WORDS = 0.35f
    }
}
