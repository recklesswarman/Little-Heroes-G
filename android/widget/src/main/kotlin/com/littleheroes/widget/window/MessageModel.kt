package com.littleheroes.widget.window

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.Reason
import com.littleheroes.widget.WidgetStore
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.util.UUID

/** Same as MAX_MESSAGE_LENGTH in shared/ledger/messages.js. */
internal const val MAX_MESSAGE = 200

/** Writes to the kids as the app's own page does: the PIN is asked only while the app is locked. */
internal class MessageModel(
    private val services: HeroServices,
    private val store: WidgetStore,
) : ViewModel() {
    var step by mutableStateOf(Step.Loading)
        private set
    var kids by mutableStateOf<List<Kid>>(emptyList())
        private set

    /** Null means every kid. */
    var kidId by mutableStateOf<String?>(null)
        private set
    var text by mutableStateOf("")
        private set
    var pin by mutableStateOf("")
        private set

    /** The message waits for the PIN. */
    var asksPin by mutableStateOf(false)
        private set
    var sending by mutableStateOf(false)
        private set
    private var checking by mutableStateOf(false)
    var trouble by mutableStateOf<Trouble?>(null)
        private set

    /** Something is on its way, so nothing can be pressed. */
    val busy get() = checking || (sending && !asksPin)
    val canSend get() = !sending && step == Step.Ask && text.isNotBlank()
    val canUnlock get() = asksPin && !checking && pin.length >= MIN_PIN

    private data class Attempt(val id: String, val kidId: String?, val text: String)

    private var attempt: Attempt? = null

    init {
        viewModelScope.launch { load() }
        viewModelScope.launch {
            services.unlock.unlockWanted.collect { wanted ->
                if (!sending) return@collect
                asksPin = wanted
                if (wanted) checkThatAPinExists()
            }
        }
    }

    private suspend fun load() {
        step = Step.Loading
        parentRefusal(services, store)?.let {
            step = it
            return
        }
        kids = withTimeoutOrNull(LOAD_MS) { services.family.kids.first { it.isNotEmpty() } }.orEmpty()
        step = if (kids.isEmpty()) Step.NoConnection else Step.Ask
    }

    fun tryAgain() {
        if (step == Step.NoConnection) viewModelScope.launch { load() }
    }

    fun sendTo(kidId: String?) {
        if (sending) return
        this.kidId = kidId
        trouble = null
    }

    fun write(newText: String) {
        if (sending) return
        text = newText.take(MAX_MESSAGE).let { if (it.lastOrNull()?.isHighSurrogate() == true) it.dropLast(1) else it }
        trouble = null
    }

    fun send() {
        if (!canSend) return
        sending = true
        trouble = null
        val message = text.trim()
        // A failed try may still have arrived, so the same message keeps its ID.
        val now = attempt?.takeIf { it.kidId == kidId && it.text == message } ?: Attempt(UUID.randomUUID().toString(), kidId, message)
        attempt = now
        viewModelScope.launch {
            val refusal = parentRefusal(services, store)
            if (refusal != null) {
                step = refusal
                sending = false
                return@launch
            }
            val wasLocked = services.unlock.unlockedUntil.value == null
            // Something else in the app may wait for the PIN too. The one typed here is only for this message.
            if (wasLocked) services.unlock.cancelUnlock()
            try {
                services.inbox.sendMessage(now.kidId, now.text, now.id)
                step = Step.Finished
            } catch (e: HeroException) {
                // Cancelled: the parent went back from the PIN, and the message is still there.
                if (e.reason != Reason.Cancelled) trouble = e.toTrouble()
            } finally {
                if (wasLocked) services.unlock.lock()
                sending = false
                asksPin = false
                pin = ""
            }
        }
    }

    private suspend fun checkThatAPinExists() {
        val isSet = try {
            services.unlock.isPinSet()
        } catch (_: HeroException) {
            true
        }
        if (isSet || !asksPin) return
        step = Step.NoPin
        services.unlock.cancelUnlock()
    }

    fun type(digit: Char) {
        if (!asksPin || checking || pin.length >= MAX_PIN) return
        trouble = null
        pin += digit
    }

    fun deleteLast() {
        if (!checking) pin = pin.dropLast(1)
    }

    fun unlock() {
        if (!canUnlock) return
        checking = true
        trouble = null
        viewModelScope.launch {
            try {
                services.unlock.unlockWithPin(pin)
            } catch (e: HeroException) {
                trouble = e.toTrouble()
            }
            pin = ""
            checking = false
        }
    }

    /** From the PIN back to the message. */
    fun backToMessage() {
        if (!asksPin || checking) return
        trouble = null
        services.unlock.cancelUnlock()
    }

    /** The window closes: whatever still waits for the PIN must not go ahead later. */
    override fun onCleared() {
        if (asksPin) services.unlock.cancelUnlock()
    }
}
