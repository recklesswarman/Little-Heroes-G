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
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.KidMessage
import com.littleheroes.core.data.Reason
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
internal data class SentMessage(val id: String, val text: String, val sentAt: Instant, val forEveryone: Boolean, val copies: List<KidMessage>)

internal data class MessageState(
    val kids: List<Kid> = emptyList(),
    /** Null means every kid. */
    val heroId: String? = null,
    val sending: Boolean = false,
    val result: SendResult? = null,
    val recent: List<SentMessage> = emptyList(),
    val bedtime: Bedtime? = null,
)

private data class Compose(val heroId: String?, val sending: Boolean = false, val result: SendResult? = null)

internal class MessageViewModel(
    private val services: HeroServices,
    private val saved: SavedStateHandle,
    private val scope: CoroutineScope = sendScope,
) : ViewModel() {
    /** Not in [state]: a text field drops letters when its text comes back late. */
    var text by mutableStateOf(saved.get<String>(TEXT).orEmpty())
        private set

    private val compose = MutableStateFlow(Compose(saved[HERO]))

    val state: StateFlow<MessageState> = combine(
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

    fun send() {
        if (compose.value.sending) return
        val heroId = compose.value.heroId
        val message = text.trim()
        val kids = state.value.kids
        val kid = kids.firstOrNull { it.id == heroId }
        val missing = when {
            message.isEmpty() -> SendResult.NoText
            kids.isEmpty() -> SendResult.KidsNotLoaded
            heroId != null && kid == null -> SendResult.NoKidPicked
            else -> null
        }
        if (missing != null) {
            compose.update { it.copy(result = missing) }
            return
        }
        compose.update { it.copy(sending = true, result = null) }
        val clientId = clientIdFor(heroId, message)
        scope.launch {
            val result = try {
                SendResult.Sent(kid, services.inbox.sendMessage(heroId, message, clientId))
            } catch (e: HeroException) {
                SendResult.Failed(e.reason, e.serverMessage)
            }
            if (result is SendResult.Sent) {
                text = ""
                saved[TEXT] = ""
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

    companion object {
        private const val TEXT = "text"
        private const val HERO = "hero"
        private const val ATTEMPT = "attempt"

        fun factory(services: HeroServices): ViewModelProvider.Factory = viewModelFactory {
            initializer { MessageViewModel(services, createSavedStateHandle()) }
        }
    }
}

/** A message to every kid is stored once per kid, with the same time. */
private fun List<KidMessage>.asSent(): List<SentMessage> =
    groupBy { if (it.forEveryone) it.sentAt to it.text else it.id }.values.map { copies ->
        val first = copies.first()
        SentMessage(first.id, first.text, first.sentAt, first.forEveryone, copies)
    }
