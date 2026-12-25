package com.littleheroes.feature.rewards

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.littleheroes.core.data.GearBonus
import com.littleheroes.core.data.GearBonusKind
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.Reason
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

internal enum class Removal { No, Asking, Working, Done }

internal data class ItemUiState(
    val row: PriceRow? = null,
    val priceText: String = "",
    val priceIsWrong: Boolean = false,
    val bonusText: String = "",
    val bonusIsWrong: Boolean = false,
    val kids: List<Kid> = emptyList(),
    val removal: Removal = Removal.No,
    val removeProblem: Problem? = null,
    /** Removed here or on another device, so there is nothing left to show. */
    val gone: Boolean = false,
)

/** One reward or shop item: its exact price, who a reward is for, what gear improves, and removing a reward. */
internal class ItemViewModel(
    services: HeroServices,
    private val saver: ChangeSaver,
    part: Part,
    private val key: String,
) : ViewModel() {
    private data class Local(
        /** Null until the parent types, so a live update can still fill the field in. */
        val price: String? = null,
        val bonus: String? = null,
        val removal: Removal = Removal.No,
        val problem: Problem? = null,
    )

    private val rewards = services.rewards
    private val local = MutableStateFlow(Local())

    private val rows = priceRows(services, saver, part)
        .map<List<PriceRow>, List<PriceRow>?> { it }
        .onStart { emit(null) }
        .catch { e -> if (e is HeroException) emit(null) else throw e }

    val state: StateFlow<ItemUiState> = combine(rows, services.kidsOrNone(), local) { all, kids, local ->
        val row = all?.find { it.item.key == key }
        val text = local.price ?: row?.price?.toString().orEmpty()
        val bonusText = local.bonus ?: row?.bonus?.percent?.toString().orEmpty()
        ItemUiState(
            row = row,
            priceText = text,
            priceIsWrong = row != null && parsePrice(text, row.item.maxPrice) == null,
            bonusText = bonusText,
            bonusIsWrong = row?.bonus != null && parseWhole(bonusText, 0, MAX_BONUS) == null,
            kids = kids,
            removal = local.removal,
            removeProblem = local.problem,
            gone = local.removal == Removal.Done || (all != null && row == null),
        )
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), ItemUiState())

    fun typePrice(text: String) = local.update { it.copy(price = text) }

    fun typeBonus(text: String) = local.update { it.copy(bonus = text) }

    /** Saves every typed number that is right. Returns false when one of them isn't. */
    fun saveTyped(): Boolean {
        val item = state.value.row?.item ?: return true
        val typed = local.value
        val price = typed.price?.let { parsePrice(it, item.maxPrice) }
        val percent = typed.bonus?.let { parseWhole(it, 0, MAX_BONUS) }
        if (price != null && price != saver.work.value.price(item)) saver.change(item, Change.Price(price))
        if (percent != null) changeBonus { it.copy(percent = percent.toInt()) }
        // A saved number is no longer typed text, so the field follows the list again if the save fails.
        local.update { it.copy(price = it.price.takeIf { price == null }, bonus = it.bonus.takeIf { percent == null }) }
        return (typed.price == null || price != null) && (typed.bonus == null || percent != null)
    }

    /** The app is going to the background and may not come back. */
    fun saveNow() {
        saveTyped()
        saver.flush()
    }

    fun chooseBonus(kind: GearBonusKind) = changeBonus { it.copy(kind = kind) }

    fun chooseAllKids() = changeKids { emptySet() }

    fun chooseKid(id: String) = changeKids { toggleKid(it, id, state.value.kids) }

    // These start from the newest choice, because a quick second tap can arrive before a redraw.
    private fun changeKids(next: (Set<String>) -> Set<String>) {
        val item = state.value.row?.item ?: return
        val now = saver.work.value.heroIds(item)
        next(now).let { if (it != now) saver.change(item, Change.Kids(it)) }
    }

    private fun changeBonus(next: (GearBonus) -> GearBonus) {
        val item = state.value.row?.item ?: return
        val now = saver.work.value.bonus(item) ?: return
        next(now).let { if (it != now) saver.change(item, Change.Bonus(it)) }
    }

    /** The page closed. Waiting changes are saved, and the next visit starts fresh. */
    fun reset() {
        saver.flush()
        saver.closed(key)
        local.value = Local()
    }

    fun askToRemove() = local.update { if (it.removal == Removal.No) it.copy(removal = Removal.Asking) else it }

    fun keep() = local.update { if (it.removal == Removal.Asking) it.copy(removal = Removal.No, problem = null) else it }

    fun remove() {
        val reward = (state.value.row?.item as? Priced.Reward)?.reward ?: return
        if (local.value.removal != Removal.Asking) return
        local.update { it.copy(removal = Removal.Working, problem = null) }
        viewModelScope.launch {
            try {
                saver.remove(key) { rewards.removeReward(reward.id) }
            } catch (e: HeroException) {
                if (e.reason != Reason.NoLongerThere) {
                    local.update { it.copy(removal = Removal.Asking, problem = e.toProblem()) }
                    return@launch
                }
            }
            saver.forget(key)
            local.update { it.copy(removal = Removal.Done) }
        }
    }

    companion object {
        fun factory(services: HeroServices, part: Part, key: String): ViewModelProvider.Factory = viewModelFactory {
            initializer { ItemViewModel(services, ChangeSaver.of(services.rewards), part, key) }
        }
    }
}
