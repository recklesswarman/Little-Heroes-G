package com.littleheroes.feature.inbox

import com.littleheroes.core.data.ApprovalRequest
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.InboxRepository
import com.littleheroes.core.data.Reason
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.firstOrNull
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** Lives as long as the app, so closing a page never cancels something half sent. */
internal val sendScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

internal data class Decision(val requests: List<ApprovalRequest>, val approve: Boolean)

/** Requests that are back in the list because their answer wasn't saved. */
internal data class Problem(val requests: List<ApprovalRequest>, val reason: Reason, val serverMessage: String?)

internal data class QueueState(
    /** Can still be undone. */
    val waiting: Decision? = null,
    /** On its way, or answered but not gone from the household's list yet. */
    val sent: List<ApprovalRequest> = emptyList(),
    val problem: Problem? = null,
    /** Answered differently by someone else first, or gone. They don't come back. */
    val tooLate: List<ApprovalRequest> = emptyList(),
) {
    fun hides(request: ApprovalRequest) = sent.any { it.isSame(request) } || waiting?.requests.orEmpty().any { it.isSame(request) }
}

/** A chore that is sent in again can reuse its id, but not its time. */
private fun ApprovalRequest.isSame(other: ApprovalRequest) = id == other.id && createdAt == other.createdAt

/**
 * Holds a decision back for a few seconds so it can be undone, then sends it once.
 * Shared by the list and the request page. Use on the main thread.
 */
internal class DecisionQueue(private val inbox: InboxRepository, private val scope: CoroutineScope) {
    private val _state = MutableStateFlow(QueueState())
    val state: StateFlow<QueueState> = _state.asStateFlow()

    private var timer: Job? = null

    /** Only the newest decision can be undone, so an earlier one is sent now. */
    fun decide(requests: List<ApprovalRequest>, approve: Boolean, undoMillis: Long) {
        val open = requests.filterNot(state.value::hides)
        if (open.isEmpty()) return
        sendNow()
        _state.update { it.copy(waiting = Decision(open, approve), problem = null, tooLate = emptyList()) }
        timer = scope.launch {
            delay(undoMillis)
            sendNow()
        }
    }

    fun undo() {
        timer?.cancel()
        _state.update { it.copy(waiting = null) }
    }

    fun sendNow() {
        timer?.cancel()
        val decision = state.value.waiting ?: return
        _state.update { it.copy(waiting = null, sent = it.sent + decision.requests) }
        scope.launch { send(decision) }
    }

    fun dismissProblem() = _state.update { it.copy(problem = null, tooLate = emptyList()) }

    private suspend fun send(decision: Decision) {
        val unsent = decision.requests.toMutableList()
        val failed = mutableListOf<ApprovalRequest>()
        val tooLate = mutableListOf<ApprovalRequest>()
        var error: HeroException? = null
        while (unsent.isNotEmpty() && error?.reason !in STOPS_THE_REST) {
            val request = unsent.removeAt(0)
            try {
                if (decision.approve) inbox.approve(request, unsent.size) else inbox.reject(request, unsent.size)
            } catch (e: HeroException) {
                // Not when someone else gave the same answer: the repository takes that as done.
                if (e.reason == Reason.NoLongerThere) {
                    tooLate += request
                } else {
                    error = e
                    failed += request
                }
            }
        }
        val back = failed + unsent
        _state.update {
            it.copy(
                sent = it.sent - back.toSet(),
                problem = error?.let { e -> Problem(back, e.reason, e.serverMessage) } ?: it.problem,
                tooLate = it.tooLate + tooLate,
            )
        }
        forgetWhenGone(decision.requests - back.toSet())
    }

    /** Until the list catches up, an answered request must not show up again. */
    private suspend fun forgetWhenGone(answered: List<ApprovalRequest>) {
        if (answered.isEmpty()) return
        inbox.requests
            .catch { if (it !is HeroException) throw it }
            .firstOrNull { all -> all.none { request -> answered.any(request::isSame) } }
            ?: return
        _state.update { it.copy(sent = it.sent - answered.toSet()) }
    }

    companion object {
        /** These would only fail the same way again, or ask for the PIN once per request. */
        private val STOPS_THE_REST = setOf(Reason.Offline, Reason.Cancelled, Reason.NotAllowed, Reason.TooManyTries)

        private var latest: DecisionQueue? = null

        /** The same queue for every page, so a page that opens mid-send knows what was already answered. */
        fun of(inbox: InboxRepository): DecisionQueue =
            latest?.takeIf { it.inbox === inbox } ?: DecisionQueue(inbox, sendScope).also { latest = it }
    }
}
