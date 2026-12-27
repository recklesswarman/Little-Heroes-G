package com.littleheroes.feature.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.contract.StoryVoice
import com.littleheroes.core.contract.StoryVoices
import com.littleheroes.core.data.FamilyStories
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.WEB_ORIGIN
import com.littleheroes.core.voice.NoVoiceException
import com.littleheroes.core.voice.StorySpeaker
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

/** A pet whose voice can be picked. */
internal data class Reader(val petId: String, val name: String, val kind: String?, val pictureUrl: String?, val voice: StoryVoice, val isHomemade: Boolean = false)

/** The web's pets, and the homemade ones that are for this kid. */
internal fun readersFor(kid: Kid, family: FamilyStories): List<Reader> =
    StoryVoices.pets.map { Reader(it.id, it.name, it.kind, "$WEB_ORIGIN/${it.picture}", it.voice) } +
        family.homemadePets.filter { it.heroId == null || it.heroId == kid.id }
            .map { Reader(it.id, it.name, it.kind, it.pictureUrl, StoryVoices.ofKind(it.kind), isHomemade = true) }

/** Plays one sample at a time. Listening to a voice doesn't pick it. */
internal class VoiceSamples(private val speaker: StorySpeaker) : ViewModel() {
    /** The pet that is being heard. */
    val playing = MutableStateFlow<String?>(null)
    val failed = MutableStateFlow(false)
    private var job: Job? = null

    fun toggle(petId: String, line: String, voice: StoryVoice) {
        val wasPlaying = playing.value == petId
        stop()
        if (wasPlaying) return
        playing.value = petId
        job = viewModelScope.launch {
            try {
                speaker.read(line, voice)
            } catch (e: CancellationException) {
                throw e
            } catch (_: NoVoiceException) {
                failed.value = true
            }
            playing.value = null
        }
    }

    fun stop() {
        job?.cancel()
        playing.value = null
        failed.value = false
    }
}
