package com.littleheroes.core.design

import android.content.Context
import android.media.AudioAttributes
import android.media.SoundPool
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import androidx.annotation.RawRes
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.edit
import java.util.Locale

/** Short, soft clicks by Kenney (licenses/kenney-sounds.txt). Never bells or chimes. */
enum class KidSound(@param:RawRes internal val file: Int) {
    Tap(R.raw.sound_tap),
    Open(R.raw.sound_open),
    Close(R.raw.sound_close),
    Place(R.raw.sound_place),
    Jump(R.raw.sound_jump),
}

@Stable
interface KidSounds {
    /** Remembered between starts. Turning sounds off doesn't stop reading aloud. */
    var muted: Boolean
    fun play(sound: KidSound)
}

/** Reads words to kids who can't read them yet. One thing at a time: a new one stops the last. */
@Stable
interface ReadAloud {
    /** What is being read now, or null. */
    val speaking: String?
    fun speak(text: String)

    /** For a word that a kid wants to hear bit by bit. */
    fun speakSlowly(text: String) = speak(text)
    fun stop()
}

private object NoSounds : KidSounds {
    override var muted = true
    override fun play(sound: KidSound) = Unit
}

private object NoVoice : ReadAloud {
    override val speaking: String? = null
    override fun speak(text: String) = Unit
    override fun stop() = Unit
}

/** Silent in tests and previews, unless they provide their own. */
val LocalKidSounds = staticCompositionLocalOf<KidSounds> { NoSounds }
val LocalReadAloud = staticCompositionLocalOf<ReadAloud> { NoVoice }

/** Gives every kid's screen this tablet's speaker and voice. */
@Composable
fun SoundAndVoice(content: @Composable () -> Unit) {
    val context = LocalContext.current.applicationContext
    val sounds = remember { TabletSounds(context) }
    val voice = remember { TabletVoice(context) }
    DisposableEffect(Unit) {
        onDispose {
            sounds.close()
            voice.close()
        }
    }
    CompositionLocalProvider(LocalKidSounds provides sounds, LocalReadAloud provides voice, content = content)
}

private class TabletSounds(context: Context) : KidSounds {
    private val saved = context.getSharedPreferences("sounds", Context.MODE_PRIVATE)
    private val pool = SoundPool.Builder()
        .setMaxStreams(4)
        .setAudioAttributes(
            AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_GAME).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build(),
        )
        .build()
    private val loaded = KidSound.entries.associateWith { pool.load(context, it.file, 1) }
    private var off by mutableStateOf(saved.getBoolean("muted", false))

    override var muted: Boolean
        get() = off
        set(value) {
            off = value
            saved.edit { putBoolean("muted", value) }
        }

    override fun play(sound: KidSound) {
        if (!off) pool.play(loaded.getValue(sound), VOLUME, VOLUME, 1, 0, 1f)
    }

    fun close() = pool.release()

    private companion object {
        const val VOLUME = 0.6f
    }
}

private class TabletVoice(context: Context) : ReadAloud {
    override var speaking by mutableStateOf<String?>(null)
        private set

    private var ready = false
    private var rate = USUAL_RATE
    private val engine: TextToSpeech = TextToSpeech(context) { status -> started(status == TextToSpeech.SUCCESS) }

    /** The voice takes a moment to start, so the first words wait for it. */
    private fun started(works: Boolean) {
        if (!works) {
            speaking = null
            return
        }
        ready = true
        engine.setLanguage(Locale.US)
        engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String) = Unit
            override fun onDone(id: String) = finished(id)

            @Deprecated("Still called by older voices")
            override fun onError(id: String) = finished(id)
            override fun onError(id: String, code: Int) = finished(id)
        })
        speaking?.let(::say)
    }

    /** The voice answers about earlier words too, after new ones have started. */
    private fun finished(id: String) {
        if (id == speaking?.hashCode().toString()) speaking = null
    }

    override fun speak(text: String) = speak(text, USUAL_RATE)

    override fun speakSlowly(text: String) = speak(text, SLOW_RATE)

    private fun speak(text: String, rate: Float) {
        speaking = text
        this.rate = rate
        if (ready) say(text)
    }

    private fun say(text: String) {
        engine.setSpeechRate(rate)
        if (engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, text.hashCode().toString()) != TextToSpeech.SUCCESS) speaking = null
    }

    override fun stop() {
        speaking = null
        if (ready) engine.stop()
    }

    fun close() {
        speaking = null
        engine.shutdown()
    }

    private companion object {
        const val USUAL_RATE = 0.9f
        const val SLOW_RATE = 0.45f
    }
}
