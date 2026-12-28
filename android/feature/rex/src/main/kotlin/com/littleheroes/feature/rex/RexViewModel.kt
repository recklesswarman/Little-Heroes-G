package com.littleheroes.feature.rex

import androidx.annotation.StringRes
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.contract.PhraseKind
import com.littleheroes.core.contract.RexHabit
import com.littleheroes.core.contract.RexPhrase
import com.littleheroes.core.contract.RexRules
import com.littleheroes.core.contract.StoryVoice
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.RexRepository
import com.littleheroes.core.data.RexSettings
import com.littleheroes.core.data.isListFull
import com.littleheroes.core.voice.NoVoiceException
import com.littleheroes.core.voice.StorySpeaker
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID

/** A phrase that is being written. [old] is null for a new one. */
internal data class Draft(val old: RexPhrase?, val id: String, val text: String, val kind: PhraseKind) {
    /** What would be saved, or null when there is nothing to save. */
    val phrase: RexPhrase? get() = RexRules.tidyPhrase(text)?.let { RexPhrase(id, it, kind) }?.takeIf { it != old }
}

internal data class RexState(
    /** Null until the first answer. */
    val saved: RexSettings? = null,
    val offline: Boolean = false,
    /** One change at a time. */
    val busy: Boolean = false,
    @param:StringRes val problem: Int? = null,
    /** For trying out `{name}`. */
    val kidName: String? = null,
    val draft: Draft? = null,
    /** What is being heard: a voice's name or a phrase's ID. */
    val hearing: String? = null,
    val noSound: Boolean = false,
)

internal class RexViewModel(private val services: HeroServices, private val speaker: StorySpeaker) : ViewModel() {
    private val _state = MutableStateFlow(RexState())
    val state: StateFlow<RexState> = _state.asStateFlow()
    private var watching: Job? = null
    private var reading: Job? = null

    init {
        retry()
        viewModelScope.launch {
            services.family.kids.catch { }.collect { kids -> _state.update { it.copy(kidName = kids.firstOrNull()?.name) } }
        }
    }

    fun retry() {
        watching?.cancel()
        _state.update { it.copy(offline = false) }
        watching = viewModelScope.launch {
            // Without a connection the data layer may simply stay quiet.
            val slow = launch {
                delay(SLOW_MS)
                _state.update { it.copy(offline = it.saved == null) }
            }
            services.rex.settings
                .catch {
                    slow.cancel()
                    _state.update { it.copy(offline = it.saved == null) }
                }
                .collect { saved -> _state.update { it.copy(saved = saved, offline = false) } }
        }
    }

    fun closeProblem() = _state.update { it.copy(problem = null) }

    fun toggle(habit: RexHabit) {
        val habits = _state.value.saved?.habits ?: return
        change { setHabits(if (habit in habits) habits - habit else habits + habit) }
    }

    fun write(phrase: RexPhrase?) = _state.update {
        val draft = if (phrase == null) Draft(null, "cp_${UUID.randomUUID()}", "", PhraseKind.Mine) else Draft(phrase, phrase.id, phrase.text, phrase.kind)
        it.copy(draft = draft, problem = null)
    }

    fun edit(change: Draft.() -> Draft) = _state.update { it.copy(draft = it.draft?.change(), problem = null) }

    fun closeDraft() {
        hush()
        _state.update { it.copy(draft = null, problem = null) }
    }

    fun saveDraft() {
        val draft = _state.value.draft ?: return
        val phrase = draft.phrase ?: return
        change(done = ::closeDraft) { if (draft.old == null) addPhrase(phrase) else changePhrase(phrase) }
    }

    fun deleteDraft() {
        val old = _state.value.draft?.old ?: return
        change(done = ::closeDraft) { removePhrase(old) }
    }

    fun change(done: () -> Unit = {}, send: suspend RexRepository.() -> Unit) {
        if (_state.value.busy) return
        _state.update { it.copy(busy = true, problem = null) }
        viewModelScope.launch {
            try {
                services.rex.send()
                _state.update { it.copy(busy = false) }
                done()
            } catch (e: HeroException) {
                _state.update { it.copy(busy = false, problem = e.words()) }
            }
        }
    }

    /** Plays one thing at a time. The same one again stops it. */
    fun hear(what: String, text: String, voice: StoryVoice) {
        val wasPlaying = _state.value.hearing == what
        hush()
        if (wasPlaying) return
        _state.update { it.copy(hearing = what) }
        reading = viewModelScope.launch {
            try {
                speaker.read(text, voice)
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

private fun HeroException.words(): Int = if (isListFull) R.string.rex_problem_full else when (reason) {
    Reason.Offline -> R.string.rex_problem_offline
    Reason.TooManyTries -> R.string.rex_problem_many
    Reason.Cancelled -> R.string.rex_problem_locked
    Reason.NotAllowed -> R.string.rex_problem_not_allowed
    Reason.NoLongerThere -> R.string.rex_problem_gone
    Reason.Refused, Reason.WrongSecret, Reason.Unknown -> R.string.rex_problem_unknown
}
