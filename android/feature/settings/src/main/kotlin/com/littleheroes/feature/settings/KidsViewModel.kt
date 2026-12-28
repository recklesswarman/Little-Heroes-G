package com.littleheroes.feature.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.data.Account
import com.littleheroes.core.data.FamilyKid
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Household
import com.littleheroes.core.data.Parent
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID

internal data class KidRow(val kid: FamilyKid, val level: LearningLevel)

internal data class KidsState(
    val kids: Load<List<KidRow>> = Load.Loading,
    val household: Load<Household> = Load.Loading,
    /** The address this parent signed in with. They can't remove themselves. */
    val email: String = "",
    val busy: Boolean = false,
    val note: Note? = null,
    /** Goes up each time something was done, so the page that asked can close. */
    val done: Int = 0,
)

internal class KidsViewModel(private val services: HeroServices) : ViewModel() {
    private val tries = MutableStateFlow(0)
    private val _state = MutableStateFlow(KidsState())
    val state: StateFlow<KidsState> = _state.asStateFlow()

    /** The same until it has worked, so trying again never does a change twice. */
    private var clientId = UUID.randomUUID().toString()

    init {
        val email = (services.account.account.value as? Account.Ready)?.email.orEmpty()
        _state.update { it.copy(email = email) }
        viewModelScope.launch {
            combine(services.people.kids, services.settings.levels) { kids, levels ->
                kids.map { KidRow(it, levels[it.kid.id] ?: LearningLevel.Medium) }
            }.load(tries).collect { kids -> _state.update { it.copy(kids = kids) } }
        }
        viewModelScope.launch {
            services.people.household.load(tries).collect { household -> _state.update { it.copy(household = household) } }
        }
    }

    fun retry() = tries.update { it + 1 }

    /** A note belongs to the page it happened on. */
    fun leftPage() = _state.update { it.copy(note = null) }

    fun setBalances(kid: FamilyKid, coins: Long, points: Long, level: Int) = change(Note(R.string.kids_saved, kid.kid.name)) {
        services.people.setBalances(kid.kid, kid.wallet, coins, points, level, clientId)
    }

    fun removeKid(kid: FamilyKid) = change(Note(R.string.kids_removed, kid.kid.name)) {
        services.people.removeKid(kid.kid, clientId)
    }

    fun addParent(email: String, name: String) {
        if (!isEmail(email)) {
            _state.update { it.copy(note = problem(R.string.household_bad_email)) }
            return
        }
        change(Note(R.string.household_added, email.trim())) { services.people.addParent(email, name) }
    }

    fun removeParent(parent: Parent) = change(Note(R.string.household_removed, parent.name)) { services.people.removeParent(parent) }

    private fun change(done: Note, action: suspend () -> Unit) {
        if (_state.value.busy) return
        _state.update { it.copy(busy = true, note = null) }
        viewModelScope.launch {
            try {
                action()
                clientId = UUID.randomUUID().toString()
                _state.update { it.copy(busy = false, note = done, done = it.done + 1) }
            } catch (e: HeroException) {
                _state.update { it.copy(busy = false, note = e.toNote()) }
            }
        }
    }
}

internal fun isEmail(text: String) = Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$").matches(text.trim())
