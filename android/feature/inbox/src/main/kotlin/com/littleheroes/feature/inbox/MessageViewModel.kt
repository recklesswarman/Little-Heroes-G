package com.littleheroes.feature.inbox

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.createSavedStateHandle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.littleheroes.core.data.Bedtime
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroMessage
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.KidMessage
import com.littleheroes.core.data.Reason
import com.littleheroes.core.voice.VoiceNotes
import com.littleheroes.core.voice.VoiceTools
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import java.util.UUID

/** Same as MAX_MESSAGE_LENGTH in shared/ledger/messages.js. */
internal const val MAX_MESSAGE_LENGTH = 200
private const val RECENT_MESSAGES = 10

internal sealed interface SendResult {
    /** [kid] null means every kid. [alertAt] is set when bedtime holds the alert back. */
    data class Sent(val kid: Kid?, val alertAt: Instant?) : SendResult
    data class Failed(val reason: Reason, val serverMessage: String?) : SendResult
    data object NoText : SendResult
    data object NoKidPicked : SendResult
    data object KidsNotLoaded : SendResult
}

/** One message as the parent sent it, with one entry per kid who got it. */
internal data class SentMessage(val id: String, val text: String, val sentAt: Instant, val forEveryone: Boolean, val copies: List<KidMessage>) {
    val voiceSeconds: Int? get() = copies.first().voiceSeconds
}

internal data class MessageState(
    val kids: List<Kid> = emptyList(),
    /** Null means every kid. */
    val heroId: String? = null,
    val sending: Boolean = false,
    val result: SendResult? = null,
    val recent: List<SentMessage> = emptyList(),
    val bedtime: Bedtime? = null,
    /** What the kids said and wrote. */
    val fromKids: List<HeroMessage> = emptyList(),
    /** Why the last delete didn't work. */
    val deleteProblem: Reason? = null,
)

private data class Compose(val heroId: String?, val sending: Boolean = false, val result: SendResult? = null)

internal class MessageViewModel(
    private val services: HeroServices,
    private val saved: SavedStateHandle,
    tools: VoiceTools,
    private val scope: CoroutineScope = sendScope,
) : ViewModel() {
    /** Not in [state]: a text field drops letters when its text comes back late. */
    var text by mutableStateOf(saved.get<String>(TEXT).orEmpty())
        private set

    private val compose = MutableStateFlow(Compose(saved[HERO]))

    /** The voice message being made, and the one being heard. */
    val voice = VoiceNotes(tools, viewModelScope)

    /** Written messages are read by opening the page, and still say New until the parent leaves it. */
    private val justRead = MutableStateFlow(emptySet<String>())
    private val deleteProblem = MutableStateFlow<Reason?>(null)

    private val fromKids = combine(services.inbox.fromKids.keepTrying(), justRead) { all, read ->
        all.value.orEmpty().map { if (it.id in read) it.copy(isNew = true) else it }
    }

    private val page = combine(
        services.family.kids.keepTrying(),
        services.inbox.messages.keepTrying(),
        services.security.bedtime.keepTrying(),
        compose,
    ) { kids, messages, bedtime, compose ->
        MessageState(
            kids = kids.value.orEmpty(),
            heroId = compose.heroId,
            sending = compose.sending,
            result = compose.result,
            recent = messages.value.orEmpty().asSent().take(RECENT_MESSAGES),
            bedtime = bedtime.value?.takeIf { it.enabled },
        )
    }

    val state: StateFlow<MessageState> = combine(page, fromKids, deleteProblem) { page, fromKids, problem ->
        page.copy(fromKids = fromKids, deleteProblem = problem)
    }.stateIn(viewModelScope, WhileShown, MessageState(heroId = compose.value.heroId))

    fun write(newText: String) {
        if (compose.value.sending) return
        text = newText.take(MAX_MESSAGE_LENGTH).let { if (it.lastOrNull()?.isHighSurrogate() == true) it.dropLast(1) else it }
        saved[TEXT] = text
        dismissResult()
    }

    fun sendTo(heroId: String?) {
        if (compose.value.sending) return
        saved[HERO] = heroId
        compose.value = Compose(heroId)
    }

    fun dismissResult() = compose.update { it.copy(result = null) }

    /** While the page is open: everything that can be read at a glance is read. A recording has to be heard. */
    suspend fun readWhatIsOpen() {
        // Once for each opening of the page: without a connection the mark comes back, and it would be sent again and again.
        val tried = mutableSetOf<String>()
        combine(services.inbox.fromKids.keepTrying(), services.inbox.messages.keepTrying()) { fromKids, sent ->
            val written = fromKids.value.orEmpty().filter { it.isNew && it.voiceSeconds == null }.map { it.id }
            written to sent.value.orEmpty().filter { it.isReplyNew }.map { it.id }
        }.collect { (written, answered) ->
            val new = (written + answered).filter { tried.add(it) }
            if (new.isEmpty()) return@collect
            justRead.update { it + written }
            services.inbox.markSeen(new)
        }
    }

    /** The parent left the page. A recording that wasn't sent stays, like half-written text. */
    fun leave() {
        dismissResult()
        justRead.value = emptySet()
        deleteProblem.value = null
        voice.leave()
        voice.forgetProblem()
    }

    fun hear(message: HeroMessage) = voice.toggle(message.id, { services.inbox.recording(message.id) }) {
        if (message.isNew) scope.launch { services.inbox.markSeen(listOf(message.id)) }
    }

    /** The parent's own recording: the copies of one message share it. */
    fun hear(message: SentMessage) = voice.toggle(message.id, { services.inbox.recording(message.id) })

    fun delete(messageIds: List<String>) {
        if (voice.state.value.playing in messageIds || voice.state.value.loading in messageIds) voice.leave()
        deleteProblem.value = null
        scope.launch {
            try {
                services.inbox.deleteMessages(messageIds)
            } catch (e: HeroException) {
                if (e.reason != Reason.Cancelled) deleteProblem.value = e.reason
            }
        }
    }

    fun send() {
        if (compose.value.sending) return
        // The microphone is still on: the parent hears it before it goes.
        if (voice.state.value.recording != null) return voice.finish()
        val note = voice.state.value.note
        val heroId = compose.value.heroId
        val message = text.trim()
        val kids = state.value.kids
        val kid = kids.firstOrNull { it.id == heroId }
        val missing = when {
            note == null && message.isEmpty() -> SendResult.NoText
            kids.isEmpty() -> SendResult.KidsNotLoaded
            heroId != null && kid == null -> SendResult.NoKidPicked
            else -> null
        }
        if (missing != null) {
            compose.update { it.copy(result = missing) }
            return
        }
        compose.update { it.copy(sending = true, result = null) }
        val clientId = clientIdFor(heroId, note?.id ?: message)
        if (note != null) voice.silence()
        scope.launch {
            val result = try {
                SendResult.Sent(
                    kid,
                    if (note != null) services.inbox.sendVoice(heroId, note.audio, clientId) else services.inbox.sendMessage(heroId, message, clientId),
                )
            } catch (e: HeroException) {
                SendResult.Failed(e.reason, e.serverMessage)
            }
            if (result is SendResult.Sent) {
                if (note != null) {
                    voice.drop()
                } else {
                    text = ""
                    saved[TEXT] = ""
                }
                saved.remove<ArrayList<String?>>(ATTEMPT)
            }
            compose.update { it.copy(sending = false, result = result) }
        }
    }

    /**
     * A failed try may still have arrived, so the same message keeps its id. A changed one
     * needs a new id, or the server would take it for the old one and drop it.
     */
    private fun clientIdFor(heroId: String?, message: String): String {
        val last = saved.get<ArrayList<String?>>(ATTEMPT)
        if (last != null && last[1] == heroId && last[2] == message) return last[0]!!
        return UUID.randomUUID().toString().also { saved[ATTEMPT] = arrayListOf(it, heroId, message) }
    }

    /** The tab is gone, and the microphone with it. */
    override fun onCleared() = voice.drop()

    companion object {
        private const val TEXT = "text"
        private const val HERO = "hero"
        private const val ATTEMPT = "attempt"

        fun factory(services: HeroServices, tools: VoiceTools): ViewModelProvider.Factory = viewModelFactory {
            initializer { MessageViewModel(services, createSavedStateHandle(), tools) }
        }
    }
}

/** A message to every kid is stored once per kid, with the same time. */
private fun List<KidMessage>.asSent(): List<SentMessage> =
    groupBy { if (it.forEveryone) it.sentAt to it.text else it.id }.values.map { copies ->
        val first = copies.first()
        SentMessage(first.id, first.text, first.sentAt, first.forEveryone, copies)
    }
