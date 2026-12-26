package com.littleheroes.feature.rewards

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.littleheroes.core.data.GearBonus
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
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

/** An item as the parent should see it, with what they last chose even before it is saved. */
internal data class PriceRow(
    val item: Priced,
    val price: Long,
    val heroIds: Set<String> = emptySet(),
    /** Names of the kids a reward is for, or null for every kid. */
    val kidNames: List<String>? = null,
    val bonus: GearBonus? = null,
    /** Why the last changes were not saved. */
    val problems: Map<Field, Problem> = emptyMap(),
    val saved: Set<Field> = emptySet(),
)

internal sealed interface PartState {
    data object Loading : PartState
    data class Failed(val problem: Problem) : PartState
    data class Ready(
        val rows: List<PriceRow>,
        val pills: List<Pill> = emptyList(),
        /** The [Pill.id] in use. */
        val chosen: String? = null,
        val query: String = "",
        /** How many rows there would be without [chosen]. */
        val anywhere: Int = rows.size,
    ) : PartState
}

internal data class RewardsUiState(val real: PartState = PartState.Loading, val shop: PartState = PartState.Loading) {
    fun of(part: Part) = if (part == Part.Real) real else shop
}

/** The family's list with this parent's own edits on top. */
internal fun priceRows(services: HeroServices, saver: ChangeSaver, part: Part): Flow<List<PriceRow>> {
    val items: Flow<List<Priced>> = when (part) {
        Part.Real -> services.rewards.rewards.map { all -> all.map(Priced::Reward) }
        Part.Shop -> services.rewards.shopItems.map { all -> all.map(Priced::Shop) }
    }
    val kids = if (part == Part.Real) services.family.kids else flowOf(emptyList())
    return combine(items.onEach(saver::onLive), kids, saver.work) { all, allKids, work ->
        all.map { item ->
            val heroIds = work.heroIds(item)
            PriceRow(
                item = item,
                price = work.price(item),
                heroIds = heroIds,
                kidNames = kidNames(heroIds, allKids),
                bonus = work.bonus(item),
                problems = work.problems.filterKeys { it.item == item.key }.mapKeys { it.key.field },
                saved = work.saved.filter { it.item == item.key }.mapTo(mutableSetOf()) { it.field },
            )
        }
    }
}

@OptIn(ExperimentalCoroutinesApi::class)
internal class RewardsViewModel(private val services: HeroServices, private val saver: ChangeSaver) : ViewModel() {
    private val tries = MutableStateFlow(0)
    private val kid = MutableStateFlow<String?>(null)
    private val category = MutableStateFlow<String?>(null)
    private val query = MutableStateFlow("")

    private val real = combine(priceRows(services, saver, Part.Real), services.kidsOrNone(), kid, ::realState)
    private val shop = combine(priceRows(services, saver, Part.Shop), query, category, ::shopState)

    val state: StateFlow<RewardsUiState> = combine(withRetry(real), withRetry(shop), ::RewardsUiState)
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), RewardsUiState())

    private fun withRetry(ready: Flow<PartState>): Flow<PartState> = tries.flatMapLatest {
        ready.catch { e -> if (e is HeroException) emit(PartState.Failed(e.toProblem())) else throw e }
    }

    fun tryAgain() = tries.update { it + 1 }

    fun search(text: String) {
        query.value = text
    }

    /** Shows one kid's rewards or one category. Null shows all. */
    fun choose(part: Part, id: String?) {
        if (part == Part.Real) kid.value = id else category.value = id
    }

    /** Moves the price by one step. The result never leaves the limits. */
    fun step(row: PriceRow, up: Boolean) {
        // A quick second tap can arrive before the row is redrawn, so start from the newest price.
        val now = saver.work.value.price(row.item)
        val next = (if (up) now + PRICE_STEP else now - PRICE_STEP).coerceIn(1, row.item.maxPrice)
        if (next != now) saver.change(row.item, Change.Price(next))
    }

    fun saveNow() = saver.flush()

    companion object {
        const val PRICE_STEP = 5L

        fun factory(services: HeroServices): ViewModelProvider.Factory = viewModelFactory {
            initializer { RewardsViewModel(services, ChangeSaver.of(services.rewards)) }
        }
    }
}
