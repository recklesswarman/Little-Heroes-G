package com.littleheroes.feature.rewards

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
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
    val removal: Removal = Removal.No,
    val removeProblem: Problem? = null,
    /** Removed here or on another device, so there is nothing left to show. */
    val gone: Boolean = false,
)

/** One reward or shop item: type an exact price, or remove a reward. */
internal class ItemViewModel(
    services: HeroServices,
    private val prices: PriceSaver,
    part: Part,
    private val key: String,
) : ViewModel() {
    private data class Local(
        /** Null until the parent types, so a live update can still fill the field in. */
        val typed: String? = null,
        val removal: Removal = Removal.No,
        val problem: Problem? = null,
    )

    private val rewards = services.rewards
    private val local = MutableStateFlow(Local())

    private val rows = priceRows(services, prices, part)
        .map<List<PriceRow>, List<PriceRow>?> { it }
        .onStart { emit(null) }
        .catch { e -> if (e is HeroException) emit(null) else throw e }

    val state: StateFlow<ItemUiState> = combine(rows, local) { all, local ->
        val row = all?.find { it.item.key == key }
        val text = local.typed ?: row?.price?.toString().orEmpty()
        ItemUiState(
            row = row,
            priceText = text,
            priceIsWrong = row != null && parsePrice(text, row.item.maxPrice) == null,
            removal = local.removal,
            removeProblem = local.problem,
            gone = local.removal == Removal.Done || (all != null && row == null),
        )
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), ItemUiState())

    fun type(text: String) = local.update { it.copy(typed = text) }

    /** Saves a typed price. Returns false when it can't be a price. */
    fun savePrice(): Boolean {
        val row = state.value.row ?: return true
        val typed = local.value.typed ?: return true
        val price = parsePrice(typed, row.item.maxPrice) ?: return false
        if (price != row.price) {
            prices.change(row.item, price)
            prices.flush()
        }
        return true
    }

    /** The page closed. The next visit starts fresh. */
    fun reset() {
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
                rewards.removeReward(reward.id)
            } catch (e: HeroException) {
                if (e.reason != Reason.NoLongerThere) {
                    local.update { it.copy(removal = Removal.Asking, problem = e.toProblem()) }
                    return@launch
                }
            }
            prices.forget(key)
            local.update { it.copy(removal = Removal.Done) }
        }
    }

    companion object {
        fun factory(services: HeroServices, part: Part, key: String): ViewModelProvider.Factory = viewModelFactory {
            initializer { ItemViewModel(services, PriceSaver.of(services.rewards), part, key) }
        }
    }
}
