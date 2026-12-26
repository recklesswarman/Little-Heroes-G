package com.littleheroes.feature.inbox

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.littleheroes.core.data.ApprovalRequest
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.Reason
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn

internal data class RequestState(
    val loading: Boolean = true,
    /** Null once loaded means it was answered or taken back. */
    val request: ApprovalRequest? = null,
    val kids: List<Kid> = emptyList(),
    val trouble: Reason? = null,
)

internal class RequestViewModel(
    services: HeroServices,
    private val queue: DecisionQueue,
    requestId: String,
) : ViewModel() {
    val state: StateFlow<RequestState> = combine(
        services.inbox.requests.keepTrying(),
        services.family.kids.keepTrying(),
        queue.state,
    ) { requests, kids, answers ->
        RequestState(
            loading = requests.value == null || kids.value == null,
            request = requests.value?.firstOrNull { it.id == requestId && !answers.hides(it) },
            kids = kids.value.orEmpty(),
            trouble = requests.trouble ?: kids.trouble,
        )
    }.stateIn(viewModelScope, WhileShown, RequestState())

    /** Undo is offered on the list, where the parent goes next. */
    fun decide(request: ApprovalRequest, approve: Boolean, undoMillis: Long) =
        queue.decide(listOf(request), approve, undoMillis)

    companion object {
        fun factory(services: HeroServices, requestId: String): ViewModelProvider.Factory = viewModelFactory {
            initializer { RequestViewModel(services, DecisionQueue.of(services.inbox), requestId) }
        }
    }
}
