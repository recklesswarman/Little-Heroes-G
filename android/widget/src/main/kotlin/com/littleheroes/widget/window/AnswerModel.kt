package com.littleheroes.widget.window

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.Account
import com.littleheroes.core.data.ApprovalRequest
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Reason
import com.littleheroes.widget.WidgetStore
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** One request as the window shows it. [kid] is null when the name isn't known. */
internal data class Line(val request: ApprovalRequest, val kid: String?)

internal enum class Step {
    Loading,

    /** Names what will happen and waits for the parent. */
    Ask,
    NoConnection,

    /** Someone already answered it. */
    Gone,

    /** Not a parent's device, or signed out. */
    NotAllowed,

    /** The family has no PIN yet, and it is chosen in the app. */
    NoPin,
    Finished,
}

/** What went wrong while the question stays. [minutes] until the next PIN may be tried, when that is known. */
internal data class Trouble(val reason: Reason, val serverText: String? = null, val minutes: Int? = null)

internal fun HeroException.toTrouble() = Trouble(reason, serverMessage.takeIf { reason == Reason.Refused && !it.isNullOrBlank() }, waitMinutes)

internal const val MIN_PIN = 4
internal const val MAX_PIN = 8

/** A request that the family's data doesn't have after this long is no longer waiting. */
internal const val LOAD_MS = 6_000L
private const val NAMES_MS = 2_000L

/** Null when this device may answer for a parent, or why not. The widget itself is no proof: a tablet can change hands. */
internal suspend fun parentRefusal(services: HeroServices, store: WidgetStore): Step? {
    if (!store.news.value.isParentDevice) return Step.NotAllowed
    val account = withTimeoutOrNull(LOAD_MS) { services.account.account.first { it !is Account.Loading && it !is Account.CantLoad } }
        ?: return Step.NoConnection
    return if (account is Account.Ready && account.isParent) null else Step.NotAllowed
}

/**
 * Approve, Approve all and Reject. What the window shows is fixed when it opens, and only that is answered.
 * The PIN lives only in this object's memory.
 */
internal class AnswerModel(
    private val services: HeroServices,
    private val store: WidgetStore,
    private val ask: WidgetAsk,
    private val refresh: () -> Unit,
) : ViewModel() {
    val needsPin = ask !is WidgetAsk.Reject
    val isAll = ask == WidgetAsk.ApproveAll

    var step by mutableStateOf(Step.Loading)
        private set
    var lines by mutableStateOf<List<Line>>(emptyList())
        private set
    var pin by mutableStateOf("")
        private set
    var busy by mutableStateOf(false)
        private set
    var trouble by mutableStateOf<Trouble?>(null)
        private set

    /** How many of a whole list went through. */
    var done by mutableIntStateOf(0)
        private set

    val canAnswer get() = !busy && step == Step.Ask && (!needsPin || pin.length >= MIN_PIN)

    init {
        viewModelScope.launch { load() }
    }

    private suspend fun load() {
        step = Step.Loading
        parentRefusal(services, store)?.let {
            step = it
            return
        }
        val requests = withTimeoutOrNull(LOAD_MS) { services.inbox.requests.map(::asked).first { it.isNotEmpty() } }
        val online = services.homeScreen.online.value
        if (requests == null) {
            step = if (online) Step.Gone else Step.NoConnection
            return
        }
        val kids = withTimeoutOrNull(NAMES_MS) { services.family.kids.first() }.orEmpty()
        lines = requests.map { request -> Line(request, kids.find { it.id == request.heroId }?.name) }
        step = if (online) Step.Ask else Step.NoConnection
        if (online && needsPin) checkThatAPinExists()
    }

    private fun asked(waiting: List<ApprovalRequest>) = when (ask) {
        is WidgetAsk.Approve -> waiting.filter { it.id == ask.requestId }
        is WidgetAsk.Reject -> waiting.filter { it.id == ask.requestId }
        WidgetAsk.ApproveAll -> waiting
        WidgetAsk.Message -> emptyList()
    }

    private suspend fun checkThatAPinExists() {
        val isSet = try {
            services.unlock.isPinSet()
        } catch (_: HeroException) {
            true // Entering the PIN then says what is wrong.
        }
        if (!isSet && !busy) step = Step.NoPin
    }

    fun type(digit: Char) {
        if (busy || step != Step.Ask || pin.length >= MAX_PIN) return
        trouble = null
        pin += digit
    }

    fun deleteLast() {
        if (!busy) pin = pin.dropLast(1)
    }

    /** From "No connection" back to the question, which then needs its answer again. */
    fun tryAgain() {
        if (step != Step.NoConnection) return
        if (lines.isEmpty()) viewModelScope.launch { load() } else step = Step.Ask
    }

    fun answer() {
        if (!canAnswer) return
        busy = true
        trouble = null
        viewModelScope.launch {
            val problem = try {
                // The tablet may have gone to a kid while the window was open.
                parentRefusal(services, store).also { if (it == null) answerAll() }?.let { step = it }
                null
            } catch (e: HeroException) {
                e
            }
            pin = ""
            busy = false
            when {
                problem == null -> Unit
                problem.reason == Reason.Offline -> step = Step.NoConnection
                else -> trouble = problem.toTrouble()
            }
        }
    }

    private suspend fun answerAll() {
        val answered = mutableSetOf<String>()
        try {
            if (needsPin) {
                // Something else in the app may wait for the PIN too. This one is only for what the window shows.
                services.unlock.cancelUnlock()
                services.unlock.lock()
                services.unlock.unlockWithPin(pin)
            }
            neverAsking {
                lines.forEachIndexed { index, line ->
                    try {
                        val more = lines.lastIndex - index
                        if (needsPin) services.inbox.approve(line.request, more) else services.inbox.reject(line.request, more)
                        done++
                    } catch (e: HeroException) {
                        if (e.reason != Reason.NoLongerThere) throw e
                    }
                    answered += line.request.id
                }
            }
            step = if (done == 0) Step.Gone else Step.Finished
        } finally {
            if (needsPin) services.unlock.lock()
            if (answered.isNotEmpty()) {
                lines = lines.filterNot { it.request.id in answered }.ifEmpty { lines }
                store.change { news -> news.copy(parent = news.parent?.let { it.copy(requests = it.requests.filterNot { waiting -> waiting.id in answered }) }) }
                refresh()
            }
        }
    }

    /** The app's own unlock screen isn't here, so an action that starts to wait for it is ended instead. */
    private suspend fun neverAsking(action: suspend () -> Unit) = coroutineScope {
        val watch = launch {
            services.unlock.unlockWanted.first { it }
            services.unlock.cancelUnlock()
        }
        action()
        watch.cancel()
    }
}
