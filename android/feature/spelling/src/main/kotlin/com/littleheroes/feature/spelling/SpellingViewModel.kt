package com.littleheroes.feature.spelling

import androidx.annotation.StringRes
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.contract.StoryVoice
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.KidSpelling
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.RexSettings
import com.littleheroes.core.data.SpellingRepository
import com.littleheroes.core.data.SpellingWord
import com.littleheroes.core.data.isSpellingListFull
import com.littleheroes.core.voice.NoVoiceException
import com.littleheroes.core.voice.StorySpeaker
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

internal data class SpellingState(
    /** Null until the first answer. */
    val kids: List<Kid>? = null,
    val lists: Map<String, KidSpelling> = emptyMap(),
    val offline: Boolean = false,
    /** One change at a time. */
    val busy: Boolean = false,
    @param:StringRes val problem: Int? = null,
    /** The word that is being read. */
    val hearing: String? = null,
    val noSound: Boolean = false,
) {
    fun of(kid: Kid): KidSpelling = lists[kid.id] ?: KidSpelling()
}

internal class SpellingViewModel(private val services: HeroServices, private val speaker: StorySpeaker) : ViewModel() {
    private val _state = MutableStateFlow(SpellingState())
    val state: StateFlow<SpellingState> = _state.asStateFlow()
    private var voice: StoryVoice = RexSettings().voice.sound
    private var watching: Job? = null
    private var reading: Job? = null

    init {
        retry()
        viewModelScope.launch { services.rex.settings.catch { }.collect { voice = it.voice.sound } }
    }

    fun retry() {
        watching?.cancel()
        _state.update { it.copy(offline = false) }
        watching = viewModelScope.launch {
            // Without a connection the data layer may simply stay quiet.
            val slow = launch {
                delay(SLOW_MS)
                _state.update { it.copy(offline = it.kids == null) }
            }
            combine(services.family.kids, services.spelling.lists, ::Pair)
                .catch {
                    slow.cancel()
                    _state.update { it.copy(offline = it.kids == null) }
                }
                .collect { (kids, lists) -> _state.update { it.copy(kids = kids, lists = lists, offline = false) } }
        }
    }

    fun closeProblem() = _state.update { it.copy(problem = null) }

    fun change(done: () -> Unit = {}, send: suspend SpellingRepository.() -> Unit) {
        if (_state.value.busy) return
        _state.update { it.copy(busy = true, problem = null) }
        viewModelScope.launch {
            try {
                services.spelling.send()
                _state.update { it.copy(busy = false) }
                done()
            } catch (e: HeroException) {
                _state.update { it.copy(busy = false, problem = e.words()) }
            }
        }
    }

    fun hear(word: SpellingWord) = hear(word.id, word.text, word.hint)

    /** Plays one word at a time, with its hint after it. The same one again stops it. */
    fun hear(id: String, word: String, hint: String = "") {
        val wasPlaying = _state.value.hearing == id
        hush()
        if (wasPlaying) return
        _state.update { it.copy(hearing = id) }
        reading = viewModelScope.launch {
            try {
                speaker.read(if (hint.isEmpty()) word else "$word. $hint", voice)
            } catch (_: NoVoiceException) {
                _state.update { it.copy(noSound = true) }
            }
            _state.update { it.copy(hearing = null) }
        }
    }

    fun hush() {
        reading?.cancel()
        _state.update { it.copy(hearing = null, noSound = false) }
    }

    private companion object {
        const val SLOW_MS = 10_000L
    }
}

private fun HeroException.words(): Int = if (isSpellingListFull) R.string.spelling_problem_full else when (reason) {
    Reason.Offline -> R.string.spelling_problem_offline
    Reason.TooManyTries -> R.string.spelling_problem_many
    Reason.Cancelled -> R.string.spelling_problem_locked
    Reason.NotAllowed -> R.string.spelling_problem_not_allowed
    Reason.NoLongerThere -> R.string.spelling_problem_gone
    Reason.Refused, Reason.WrongSecret, Reason.Unknown -> R.string.spelling_problem_unknown
}
