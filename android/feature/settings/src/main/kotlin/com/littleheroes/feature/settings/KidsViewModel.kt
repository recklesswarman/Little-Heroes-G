package com.littleheroes.feature.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.contract.KidChoices
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.data.Account
import com.littleheroes.core.data.FamilyKid
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Household
import com.littleheroes.core.data.NewKid
import com.littleheroes.core.data.Parent
import com.littleheroes.core.data.ProfileChange
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.ReadingLevel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID

internal data class KidRow(val kid: FamilyKid, val level: LearningLevel)

/** A kid being added. */
internal data class KidDraft(
    val name: String = "",
    val title: String = "",
    val avatar: String = KidChoices.avatars.first().url,
    val level: LearningLevel = LearningLevel.Easy,
    val reading: ReadingLevel = ReadingLevel.PreReader,
    val interests: List<String> = emptyList(),
    val habits: List<String> = emptyList(),
    val coins: Long = 50,
    val points: Long = 0,
)

internal data class KidsState(
    val kids: Load<List<KidRow>> = Load.Loading,
    val household: Load<Household> = Load.Loading,
    /** The address this parent signed in with. They can't remove themselves. */
    val email: String = "",
    val busy: Boolean = false,
    val draft: KidDraft = KidDraft(),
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

    fun draft(change: (KidDraft) -> KidDraft) = _state.update { it.copy(draft = change(it.draft)) }

    fun addKid() {
        val kid = _state.value.draft
        val name = kid.name.trim()
        if (name.isEmpty()) return
        val added = NewKid(
            name, kid.title.trim().ifEmpty { DEFAULT_TITLE }, kid.avatar, kid.level, kid.reading,
            kid.interests, kid.habits, kid.coins, kid.points,
        )
        change(Note(R.string.kids_added, name)) {
            services.people.addKid(added, clientId)
            draft { KidDraft() }
        }
    }

    fun saveProfile(kid: FamilyKid, change: ProfileChange) = change(Note(R.string.kids_saved, change.name ?: kid.kid.name)) {
        services.people.saveProfile(kid.kid, change)
    }

    /** Saves only what differs. The reading level goes last, because a learning level brings its own. */
    fun saveLearning(row: KidRow, level: LearningLevel, reading: ReadingLevel, adjusts: Boolean) =
        change(Note(R.string.kids_saved, row.kid.kid.name)) {
            val kid = row.kid.kid
            val levelChanged = level != row.level
            if (levelChanged) services.settings.setLevel(kid, level)
            if (levelChanged || reading != row.kid.readingLevel) services.people.saveProfile(kid, ProfileChange(readingLevel = reading))
            if (adjusts != row.kid.adjustsItself) services.people.setAdjustsItself(kid, adjusts)
        }

    fun startLearningAgain(kid: FamilyKid) = change(Note(R.string.kids_started_again, kid.kid.name)) {
        services.people.startLearningAgain(kid.kid)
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

    /** Moves this phone only. The kids' tablets stay where they are. */
    fun joinHousehold(code: String, invite: String) = change(Note(R.string.join_done)) {
        services.account.joinHousehold(code.trim(), invite.trim().ifEmpty { null })
    }

    private fun change(done: Note, action: suspend () -> Unit) {
        if (_state.value.busy) return
        _state.update { it.copy(busy = true, note = null) }
        viewModelScope.launch {
            try {
                action()
                clientId = UUID.randomUUID().toString()
                _state.update { it.copy(busy = false, note = done, done = it.done + 1) }
            } catch (e: HeroException) {
                val note = if (e.reason == Reason.WrongSecret) problem(R.string.join_wrong_code) else e.toNote()
                _state.update { it.copy(busy = false, note = note) }
            }
        }
    }
}

private const val DEFAULT_TITLE = "Dragon Explorer"

internal fun isEmail(text: String) = Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$").matches(text.trim())
