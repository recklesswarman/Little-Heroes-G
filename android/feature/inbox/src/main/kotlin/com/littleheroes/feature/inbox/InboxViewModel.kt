package com.littleheroes.feature.inbox

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.littleheroes.core.data.ApprovalRequest
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.Reason
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.retryWhen
import kotlinx.coroutines.flow.stateIn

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
)

internal class InboxViewModel(services: HeroServices, private val queue: DecisionQueue) : ViewModel() {
    val state: StateFlow<InboxState> = combine(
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
    }.stateIn(viewModelScope, WhileShown, InboxState())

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
