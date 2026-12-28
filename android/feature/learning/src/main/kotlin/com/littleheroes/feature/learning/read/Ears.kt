package com.littleheroes.feature.learning.read

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.compose.runtime.staticCompositionLocalOf

/** What the tablet heard. */
sealed interface Heard {
    /** Empty when nobody spoke. */
    data class Words(val text: String) : Heard

    /** The microphone may not be used. */
    data object NotAllowed : Heard

    /** The tablet can't turn speech into words, such as without its English voice data. */
    data object CantListen : Heard
}

/** Listens to a kid who reads out loud. */
interface Ears {
    val canListen: Boolean
    val isAllowed: Boolean

    /** Starts at once. [onHeard] is called once, unless [stop] is called with `forget`. Main thread only. */
    fun listen(onHeard: (Heard) -> Unit)

    /** The kid is done. With [forget] nothing is kept, such as when they leave. */
    fun stop(forget: Boolean = false)
}

/** Null: the tablet's own. Tests give their own ears. */
internal val LocalEars = staticCompositionLocalOf<Ears?> { null }

/**
 * Only the recognizer that works on the tablet itself, so a kid's voice never leaves it. The
 * ordinary one may send it to a server.
 */
internal class TabletEars(private val context: Context) : Ears {
    private var recognizer: SpeechRecognizer? = null

    override val canListen get() = SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
    override val isAllowed get() = context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    override fun listen(onHeard: (Heard) -> Unit) {
        stop(forget = true)
        val ears = try {
            SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
        } catch (_: UnsupportedOperationException) {
            onHeard(Heard.CantListen)
            return
        }
        recognizer = ears
        ears.setRecognitionListener(object : RecognitionListener {
            private fun answer(heard: Heard) {
                if (recognizer !== ears) return // Forgotten in the meantime.
                stop(forget = true)
                onHeard(heard)
            }

            override fun onResults(results: Bundle) =
                answer(Heard.Words(results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()))

            override fun onError(error: Int) = answer(
                when (error) {
                    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> Heard.Words("")
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> Heard.NotAllowed
                    else -> Heard.CantListen
                },
            )

            override fun onReadyForSpeech(params: Bundle?) = Unit
            override fun onBeginningOfSpeech() = Unit
            override fun onRmsChanged(rmsdB: Float) = Unit
            override fun onBufferReceived(buffer: ByteArray?) = Unit
            override fun onEndOfSpeech() = Unit
            override fun onPartialResults(partialResults: Bundle?) = Unit
            override fun onEvent(eventType: Int, params: Bundle?) = Unit
        })
        ears.startListening(
            Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US")
                // A kid who is still learning takes long breaks between words.
                .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 3_000)
                .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 3_000),
        )
    }

    override fun stop(forget: Boolean) {
        val ears = recognizer ?: return
        if (forget) {
            recognizer = null
            ears.destroy()
        } else {
            ears.stopListening()
        }
    }
}
