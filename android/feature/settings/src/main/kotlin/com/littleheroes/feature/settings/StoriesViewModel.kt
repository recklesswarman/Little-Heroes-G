package com.littleheroes.feature.settings

import androidx.annotation.StringRes
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.contract.StoryRules
import com.littleheroes.core.data.FamilyStories
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.KidStories
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.StoryControlsRepository
import com.littleheroes.core.data.StoryFriend
import com.littleheroes.core.data.StoryProfileChange
import com.littleheroes.core.data.isListFull
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

internal data class Stories(val kids: List<Kid>, val byKid: Map<String, KidStories>, val family: FamilyStories)

internal data class StoriesState(
    val saved: Load<Stories> = Load.Loading,
    val pickedKid: String? = null,
    /** One change at a time. The page is held until it is saved. */
    val busy: Boolean = false,
    val note: Note? = null,
    val topic: String = "",
    val idea: String = "",
) {
    val kid: Kid? get() = saved.value?.kids?.let { kids -> kids.find { it.id == pickedKid } ?: kids.firstOrNull() }
    val kidStories: KidStories get() = saved.value?.byKid?.get(kid?.id) ?: KidStories()
}

internal class StoriesViewModel(private val services: HeroServices) : ViewModel() {
    private val tries = MutableStateFlow(0)
    private val _state = MutableStateFlow(StoriesState())
    val state: StateFlow<StoriesState> = _state.asStateFlow()

    init {
        viewModelScope.launch {
            combine(services.family.kids, services.storyControls.kids, services.storyControls.family, ::Stories)
                .load(tries).collect { saved -> _state.update { it.copy(saved = saved) } }
        }
    }

    fun retry() = tries.update { it + 1 }
    fun pick(kid: Kid) = _state.update { it.copy(pickedKid = kid.id, note = null) }
    fun closeNote() = _state.update { it.copy(note = null) }
    fun typeTopic(text: String) = _state.update { it.copy(topic = text, note = null) }
    fun typeIdea(text: String) = _state.update { it.copy(idea = text, note = null) }

    fun changeProfile(kid: Kid, change: StoryProfileChange) {
        if (!change.isEmpty) save { changeProfile(kid, change) }
    }

    fun forget(kid: Kid, friend: StoryFriend) = save { forgetFriend(kid, friend) }
    fun clearMemory(kid: Kid) = save { clearMemory(kid) }
    fun setVoice(kid: Kid, petId: String?) = save { setVoice(kid, petId) }
    fun unblock(topic: String) = save { unblockTopic(topic) }
    fun setFreshIdeas(on: Boolean) = save { setFreshIdeas(on) }
    fun removeIdea(idea: String) = save { removeIdea(idea) }
    fun clearLog() = save { clearSafetyLog() }

    fun blockTopic() {
        val family = _state.value.saved.value?.family ?: return
        val topic = StoryRules.cleanTopic(_state.value.topic)
        when {
            topic == null -> refuse(R.string.topics_empty)
            topic in family.blockedTopics -> refuse(R.string.topics_already_there)
            family.blockedTopics.size >= StoryRules.MAX_TOPICS -> refuse(R.string.topics_full)
            else -> save(done = { copy(topic = "") }) { blockTopic(topic) }
        }
    }

    fun addIdea() {
        val family = _state.value.saved.value?.family ?: return
        val typed = _state.value.idea
        val idea = StoryRules.tidyIdea(typed)
        when {
            typed.isBlank() -> refuse(R.string.ideas_empty)
            idea == null -> refuse(R.string.ideas_shape)
            idea in family.ideas -> refuse(R.string.ideas_already_there)
            family.ideas.size >= StoryRules.MAX_IDEAS -> refuse(R.string.ideas_full)
            // The server also checks for scary words, which this app doesn't list.
            else -> save(refused = R.string.ideas_refused, done = { copy(idea = "") }) { addIdea(idea) }
        }
    }

    private fun refuse(@StringRes why: Int) = _state.update { it.copy(note = problem(why)) }

    private fun save(
        @StringRes refused: Int? = null,
        done: StoriesState.() -> StoriesState = { this },
        send: suspend StoryControlsRepository.() -> Unit,
    ) {
        if (_state.value.busy) return
        _state.update { it.copy(busy = true, note = null) }
        viewModelScope.launch {
            try {
                services.storyControls.send()
                _state.update { it.done().copy(busy = false) }
            } catch (e: HeroException) {
                val note = if (refused != null && e.reason == Reason.Refused && !e.isListFull) problem(refused) else e.toNote()
                _state.update { it.copy(busy = false, note = note) }
            }
        }
    }
}
