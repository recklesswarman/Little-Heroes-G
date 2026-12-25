package com.littleheroes.feature.rewards

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update

/** The two halves of the tab. */
internal enum class Part { Real, Shop }

internal data class PriceRow(
    val item: Priced,
    /** What the parent last chose, even before it is saved. */
    val price: Long,
    /** Names of the kids a reward is for, or null for every kid. */
    val kidNames: List<String>? = null,
    /** Why the last change was not saved. */
    val problem: Problem? = null,
)

internal sealed interface PartState {
    data object Loading : PartState
    data class Failed(val problem: Problem) : PartState
    data class Ready(val rows: List<PriceRow>) : PartState
}

internal data class RewardsUiState(val real: PartState = PartState.Loading, val shop: PartState = PartState.Loading) {
    fun of(part: Part) = if (part == Part.Real) real else shop
}

/** Rows as the parent should see them: the family's list with this parent's own edits on top. */
internal fun priceRows(services: HeroServices, prices: PriceSaver, part: Part): Flow<List<PriceRow>> {
    val items: Flow<List<Priced>> = when (part) {
        Part.Real -> services.rewards.rewards.map { all -> all.map(Priced::Reward) }
        Part.Shop -> services.rewards.shopItems.map { all -> all.map(Priced::Shop) }
    }
    val kids = if (part == Part.Real) services.family.kids else flowOf(emptyList())
    return combine(items.onEach(prices::onLive), kids, prices.work) { all, allKids, work ->
        all.map { item ->
            PriceRow(
                item = item,
                price = work.edits[item.key]?.price ?: item.price,
                kidNames = (item as? Priced.Reward)?.let { kidNames(it.reward.heroIds, allKids) },
                problem = work.problems[item.key],
            )
        }
    }
}

private fun kidNames(heroIds: Set<String>, kids: List<Kid>): List<String>? {
    val names = kids.filter { it.id in heroIds }.map { it.name }
    return names.takeUnless { heroIds.isEmpty() || (kids.isNotEmpty() && names.size == kids.size) }
}

@OptIn(ExperimentalCoroutinesApi::class)
internal class RewardsViewModel(private val services: HeroServices, private val prices: PriceSaver) : ViewModel() {
    private val tries = MutableStateFlow(0)

    val state: StateFlow<RewardsUiState> = combine(part(Part.Real), part(Part.Shop), ::RewardsUiState)
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), RewardsUiState())

    private fun part(part: Part): Flow<PartState> = tries.flatMapLatest {
        // Named types: the compiler otherwise settles on Ready and refuses the Failed below.
        val rows: Flow<PartState> = priceRows(services, prices, part).map { PartState.Ready(it) }
        rows.catch { e -> if (e is HeroException) emit(PartState.Failed(e.toProblem())) else throw e }
    }

    fun tryAgain() = tries.update { it + 1 }

    /** Moves the price by one step. The result never leaves the limits. */
    fun step(row: PriceRow, up: Boolean) {
        // A quick second tap can arrive before the row is redrawn, so start from the newest price.
        val now = prices.work.value.edits[row.item.key]?.price ?: row.price
        val next = (if (up) now + PRICE_STEP else now - PRICE_STEP).coerceIn(1, row.item.maxPrice)
        if (next != now) prices.change(row.item, next)
    }

    fun saveNow() = prices.flush()

    companion object {
        const val PRICE_STEP = 5L

        fun factory(services: HeroServices): ViewModelProvider.Factory = viewModelFactory {
            initializer { RewardsViewModel(services, PriceSaver.of(services.rewards)) }
        }
    }
}
