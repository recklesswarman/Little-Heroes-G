package com.littleheroes.widget.window

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.Account
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import com.littleheroes.widget.WidgetStore
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/** Which kid a new widget is for. */
internal class KidPickModel(services: HeroServices, private val store: WidgetStore, private val widgetId: Int) : ViewModel() {
    sealed interface State {
        data object Loading : State
        data object SignedOut : State
        data class Pick(val kids: List<Kid>) : State
        data object Picked : State
    }

    var state by mutableStateOf<State>(State.Loading)
        private set

    init {
        viewModelScope.launch {
            // The store must know the family first, or the choice would go when it hears of it.
            combine(services.account.account, store.news) { account, news -> if (account is Account.Ready && !news.isSignedIn) Account.Loading else account }
                .collectLatest { account ->
                    when (account) {
                        Account.Loading, is Account.CantLoad -> Unit
                        Account.SignedOut, is Account.NoHousehold -> state = State.SignedOut
                        is Account.Ready -> services.family.kids.first { it.isNotEmpty() }.let { kids ->
                            if (state == State.Picked) return@let
                            state = State.Pick(kids)
                            kids.singleOrNull()?.let { pick(it.id) }
                        }
                    }
                }
        }
    }

    fun pick(kidId: String) {
        if (state !is State.Pick) return
        store.change { it.copy(chosen = it.chosen + (widgetId to kidId)) }
        state = State.Picked
    }
}
