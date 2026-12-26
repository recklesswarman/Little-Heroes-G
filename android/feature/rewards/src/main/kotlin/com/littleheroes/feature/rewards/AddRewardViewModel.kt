package com.littleheroes.feature.rewards

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.createSavedStateHandle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.NewReward
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.io.Serializable
import java.util.UUID

/** The server cuts longer names. */
internal const val MAX_NAME = 120
internal const val MAX_DESCRIPTION = 300

/** Category names as the web stores them. */
internal enum class RewardCategory { Experience, Outing, Treat, Privilege }

/** What the parent has filled in so far. Serializable, so it also survives Android closing the app. */
internal data class Draft(
    val name: String = "",
    val price: String = "60",
    val category: RewardCategory = RewardCategory.Experience,
    val icon: String = DEFAULT_ICON,
    val description: String = "",
    /** Empty means every kid. */
    val heroIds: Set<String> = emptySet(),
) : Serializable {
    val nameIsMissing get() = name.isBlank()
    val nameIsTooLong get() = name.trim().length > MAX_NAME
    val priceIsWrong get() = parsePrice(price, MAX_PRICE) == null
    val descriptionIsTooLong get() = description.trim().length > MAX_DESCRIPTION
    val isRight get() = !nameIsMissing && !nameIsTooLong && !priceIsWrong && !descriptionIsTooLong

    private companion object {
        const val serialVersionUID = 1L
    }
}

internal data class AddRewardUiState(
    val draft: Draft = Draft(),
    val kids: List<Kid> = emptyList(),
    /** Fields are checked once the parent has tried to add. */
    val showChecks: Boolean = false,
    val saving: Boolean = false,
    val problem: Problem? = null,
    val addedName: String? = null,
)

internal class AddRewardViewModel(services: HeroServices, private val savedState: SavedStateHandle) : ViewModel() {
    private data class Progress(
        val showChecks: Boolean = false,
        val saving: Boolean = false,
        val problem: Problem? = null,
        val addedName: String? = null,
    )

    private val rewards = services.rewards
    private val draft = savedState.getStateFlow(DRAFT, Draft())
    private val progress = MutableStateFlow(Progress())

    /** One per form and kept with it, so every retry is known to be the same reward. */
    private val clientId: String
        get() = savedState[CLIENT_ID] ?: UUID.randomUUID().toString().also { savedState[CLIENT_ID] = it }

    val state: StateFlow<AddRewardUiState> = combine(draft, progress, services.kidsOrNone()) { draft, progress, kids ->
        AddRewardUiState(draft, kids, progress.showChecks, progress.saving, progress.problem, progress.addedName)
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), AddRewardUiState(draft.value))

    fun edit(change: (Draft) -> Draft) {
        if (progress.value.saving) return
        savedState[DRAFT] = change(draft.value)
        progress.update { it.copy(problem = null) }
    }

    fun chooseAllKids() = edit { it.copy(heroIds = emptySet()) }

    fun chooseKid(id: String) = edit { it.copy(heroIds = toggleKid(it.heroIds, id, state.value.kids)) }

    /** Returns false when something still needs fixing. A second tap does nothing. */
    fun add(): Boolean {
        if (progress.value.saving) return true
        val draft = draft.value
        if (!draft.isRight) {
            progress.update { it.copy(showChecks = true, problem = null) }
            return false
        }
        val reward = NewReward(
            title = draft.name.trim(),
            costPoints = checkNotNull(parsePrice(draft.price, MAX_PRICE)),
            category = draft.category.name,
            icon = draft.icon,
            description = draft.description.trim(),
            heroIds = stillHere(draft.heroIds),
            clientId = clientId,
        )
        progress.value = Progress(saving = true)
        viewModelScope.launch {
            try {
                rewards.addReward(reward)
                // Stays busy until the page closes, so a late tap can't add it again.
                progress.update { it.copy(addedName = reward.title) }
            } catch (e: HeroException) {
                progress.value = Progress(problem = e.toProblem())
            }
        }
        return true
    }

    /** Leaves out kids who were removed while the form was open. */
    private fun stillHere(heroIds: Set<String>): Set<String> {
        val kids = state.value.kids.map { it.id }.toSet()
        return if (kids.isEmpty()) heroIds else heroIds intersect kids
    }

    /** The page closed. The next visit starts with an empty form. */
    fun reset() {
        savedState[DRAFT] = Draft()
        savedState.remove<String>(CLIENT_ID)
        progress.value = Progress()
    }

    companion object {
        private const val DRAFT = "draft"
        private const val CLIENT_ID = "clientId"

        fun factory(services: HeroServices): ViewModelProvider.Factory = viewModelFactory {
            initializer { AddRewardViewModel(services, createSavedStateHandle()) }
        }
    }
}
