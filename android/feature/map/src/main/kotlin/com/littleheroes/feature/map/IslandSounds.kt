package com.littleheroes.feature.map

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.littleheroes.core.design.LocalKidSounds
import com.littleheroes.core.sound.RATE
import com.littleheroes.core.sound.Recording
import com.littleheroes.core.sound.Speaker
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.withContext
import kotlin.math.PI
import kotlin.math.min
import kotlin.math.sin

/** The web's lullaby (startLullaby in src/audio/sfx.js), hummed softly instead of played on a music box. */
private val lullaby = listOf(
    261.63, 329.63, 392.00, 440.00, 392.00, 329.63, 293.66, 261.63, 329.63, 392.00, 523.25, 493.88, 440.00, 392.00, 329.63, 261.63,
)

/** The three crystals, from the web's TOY_BOX_ENTITIES. */
private val crystals = listOf(261.63, 329.63, 392.00)

private const val STEP = 0.9
private const val VOLUME = 0.35f

/** Notes that swell and fade like a voice, without a hard start. Each one runs a little into the next. */
internal fun hum(notes: List<Double>, step: Double = STEP): ShortArray {
    val stepSize = (step * RATE).toInt()
    val length = stepSize * 3 / 2
    val out = FloatArray(stepSize * notes.size)
    notes.forEachIndexed { i, pitch ->
        for (n in 0 until length) {
            val time = n.toDouble() / RATE
            val swell = min(1.0, time / 0.2) * min(1.0, (length - n) / (RATE * 0.6))
            val wave = sin(2 * PI * pitch * time) + 0.2 * sin(4 * PI * pitch * time)
            // The end of the last note goes under the first, so the song goes round without a gap.
            out[(i * stepSize + n) % out.size] += (wave * swell * swell * 0.38).toFloat()
        }
    }
    return ShortArray(out.size) { (out[it].coerceIn(-1f, 1f) * Short.MAX_VALUE).toInt().toShort() }
}

internal class IslandSounds(context: Context) {
    // Only made when there is something to hear.
    private val speaker = lazy { Speaker(context) }
    private var turn = 0

    /** Plays until it is cancelled. */
    suspend fun sing() {
        val song = withContext(Dispatchers.Default) { Recording(hum(lullaby)) }
        val playing = speaker.value.play(song, volume = VOLUME, isLoop = true)
        try {
            awaitCancellation()
        } finally {
            speaker.value.stop(playing)
        }
    }

    suspend fun crystal() {
        val note = crystals[turn++ % crystals.size]
        speaker.value.play(withContext(Dispatchers.Default) { Recording(hum(listOf(note, 0.0))) }, volume = VOLUME)
    }

    fun close() {
        if (speaker.isInitialized()) speaker.value.close()
    }
}

/** The lullaby plays while [isSinging] and the app is in front, unless this tablet's sounds are off. */
@Composable
internal fun rememberIslandSounds(isSinging: Boolean): IslandSounds {
    val context = LocalContext.current
    val sounds = remember { IslandSounds(context) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val isOn = isSinging && !LocalKidSounds.current.muted
    LaunchedEffect(isOn) {
        if (isOn) lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { sounds.sing() }
    }
    DisposableEffect(Unit) { onDispose { sounds.close() } }
    return sounds
}
