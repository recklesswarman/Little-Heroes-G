package com.littleheroes.feature.inbox

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.littleheroes.core.data.ApprovalRequest
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.ItemSeries
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.MissedChore
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.SeriesStage
import com.littleheroes.core.data.WeeklyOverview
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.retryWhen
import kotlinx.coroutines.flow.stateIn
import java.time.LocalDate

internal data class InboxState(
    /** Null while loading. */
    val requests: List<ApprovalRequest>? = null,
    val kids: List<Kid> = emptyList(),
    val waiting: Decision? = null,
    val problem: Problem? = null,
    /** The parent's answer to these came too late. */
    val tooLate: List<ApprovalRequest> = emptyList(),
    /** Why the list can't be read right now. */
    val trouble: Reason? = null,
    /** Chores the server refused. */
    val missed: List<MissedChore> = emptyList(),
    /** Ids of those whose answer is on its way. */
    val answering: Set<String> = emptySet(),
    /** Why the last such answer didn't arrive. */
    val missedProblem: Pair<Reason, String?>? = null,
    /** Kids' messages and answers that this parent hasn't read or heard. */
    val newMessages: Int = 0,
    val weekly: WeeklyOverview = WeeklyOverview(),
    /** The new items of the weeks that wait, with their pictures. Only while the parent has the app unlocked. */
    val newItems: Map<LocalDate, ItemSeries> = emptyMap(),
) {
    val isNothing: Boolean get() = requests.isNullOrEmpty() && missed.isEmpty() && weekly.forInbox.isEmpty()
}

internal class InboxViewModel(private val services: HeroServices, private val queue: DecisionQueue) : ViewModel() {
    private val answering = MutableStateFlow(emptySet<String>())
    private val missedProblem = MutableStateFlow<Pair<Reason, String?>?>(null)

    private val requestsState = combine(
        services.inbox.requests.keepTrying(),
        services.family.kids.keepTrying(),
        queue.state,
    ) { requests, kids, answers ->
        InboxState(
            requests = if (kids.value == null) null else requests.value?.filterNot(answers::hides),
            kids = kids.value.orEmpty(),
            waiting = answers.waiting,
            problem = answers.problem,
            tooLate = answers.tooLate,
            trouble = requests.trouble ?: kids.trouble,
        )
    }

    private val newMessages = combine(services.inbox.fromKids.keepTrying(), services.inbox.messages.keepTrying()) { fromKids, sent ->
        fromKids.value.orEmpty().count { it.isNew } + sent.value.orEmpty().count { it.isReplyNew }
    }

    private val weekly = services.weeklyItems.overview.keepTrying().map { it.value ?: WeeklyOverview() }
    private val newItems = MutableStateFlow(emptyMap<LocalDate, ItemSeries>())

    init {
        viewModelScope.launch {
            combine(weekly, services.unlock.unlockedUntil) { overview, until ->
                // Small pictures on a card are no reason to ask for the PIN.
                if (until == null) emptyList() else overview.forInbox.filter { it.stage == SeriesStage.Ready }.map { it.week to it.waiting }
            }.distinctUntilChanged().collectLatest { weeks ->
                newItems.value = weeks.mapNotNull { (week, _) ->
                    try {
                        week to services.weeklyItems.series(week)
                    } catch (_: HeroException) {
                        // The card then only says how many there are.
                        null
                    }
                }.toMap()
            }
        }
    }

    private val inboxState = combine(
        requestsState,
        services.inbox.missed.keepTrying(),
        answering,
        missedProblem,
        newMessages,
    ) { state, missed, sending, problem, new ->
        state.copy(missed = missed.value.orEmpty(), answering = sending, missedProblem = problem, newMessages = new)
    }

    val state: StateFlow<InboxState> = combine(inboxState, weekly, newItems) { state, overview, items ->
        state.copy(weekly = overview, newItems = items)
    }.stateIn(viewModelScope, WhileShown, InboxState())

    fun count(chore: MissedChore) = answer(chore) { services.inbox.countMissed(it) }
    fun remove(chore: MissedChore) = answer(chore) { services.inbox.removeMissed(it) }
    fun dismissMissedProblem() {
        missedProblem.value = null
    }

    /** On the scope that outlives the page, so leaving it doesn't cut the answer off. */
    private fun answer(chore: MissedChore, send: suspend (MissedChore) -> Unit) {
        if (chore.id in answering.value) return
        answering.update { it + chore.id }
        missedProblem.value = null
        sendScope.launch {
            try {
                send(chore)
            } catch (e: HeroException) {
                // The parent closing the PIN screen is no problem to report.
                if (e.reason != Reason.Cancelled) missedProblem.value = e.reason to e.serverMessage
            } finally {
                answering.update { it - chore.id }
            }
        }
    }

    fun decide(requests: List<ApprovalRequest>, approve: Boolean, undoMillis: Long) = queue.decide(requests, approve, undoMillis)
    fun undo() = queue.undo()
    fun dismissProblem() = queue.dismissProblem()

    /** The parent can't reach Undo anymore, so the decision goes out now. */
    fun leave() = queue.sendNow()

    companion object {
        fun factory(services: HeroServices): ViewModelProvider.Factory = viewModelFactory {
            initializer { InboxViewModel(services, DecisionQueue.of(services.inbox)) }
        }
    }
}

/** Long enough to survive a rotation. */
internal val WhileShown = SharingStarted.WhileSubscribed(5_000)

private const val RETRY_MILLIS = 5_000L

/** The newest value, null until there is one, and why no newer one can be read. */
internal data class Loaded<T : Any>(val value: T? = null, val trouble: Reason? = null)

/** Keeps reading after a failure. Starts empty, so one slow source doesn't hide what the others say. */
internal fun <T : Any> Flow<T>.keepTrying(): Flow<Loaded<T>> {
    var last: T? = null
    return map { Loaded(it.also { last = it }) }
        .retryWhen { cause, _ ->
            if (cause !is HeroException) return@retryWhen false
            emit(Loaded(last, cause.reason))
            delay(RETRY_MILLIS)
            true
        }
        .onStart { emit(Loaded(last)) }
}
