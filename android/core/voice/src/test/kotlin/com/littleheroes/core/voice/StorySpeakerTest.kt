package com.littleheroes.core.voice

import android.os.Looper
import android.speech.tts.TextToSpeech
import com.littleheroes.core.contract.StoryVoice
import com.littleheroes.core.data.StoryReadingRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowTextToSpeech
import kotlin.time.Duration

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36, 37])
class StorySpeakerTest {
    private val nothingRecorded = object : StoryReadingRepository {
        override suspend fun recording(text: String, voice: StoryVoice, patience: Duration): ByteArray? = null
    }
    private var problem: Throwable? = null

    private fun read(): Job = CoroutineScope(Dispatchers.Main).launch {
        try {
            AndroidStorySpeaker(RuntimeEnvironment.getApplication(), nothingRecorded).read("Once upon a time", StoryVoice("af_sky", 1.4f, 1.02f))
        } catch (e: NoVoiceException) {
            problem = e
        }
    }

    private val voice get() = shadowOf(ShadowTextToSpeech.getLastTextToSpeechInstance())
    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    private fun engineIs(status: Int) {
        idle()
        voice.onInitListener.onInit(status)
        idle()
    }

    @Test
    fun withoutARecordingTheDeviceReads() {
        ShadowTextToSpeech.addLanguageAvailability(java.util.Locale.US)
        val job = read()
        engineIs(TextToSpeech.SUCCESS)
        assertEquals("Once upon a time", voice.lastSpokenText)
        idle()
        assertTrue(job.isCompleted)
        assertEquals(null, problem)
        assertTrue(voice.isShutdown)
    }

    @Test
    fun aDeviceWithoutAVoiceSaysSo() {
        val job = read()
        engineIs(TextToSpeech.ERROR)
        assertTrue(job.isCompleted)
        assertTrue(problem is NoVoiceException)
        assertTrue(voice.isShutdown)
    }

    @Test
    fun stoppingBeforeTheVoiceIsReadyStaysQuiet() {
        val job = read()
        idle()
        job.cancel()
        idle()
        assertTrue(voice.isShutdown)
        assertFalse(voice.lastSpokenText == "Once upon a time")
    }
}
