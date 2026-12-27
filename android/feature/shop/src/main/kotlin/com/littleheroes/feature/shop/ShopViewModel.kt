package com.littleheroes.feature.shop

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.ItemGroup
import com.littleheroes.core.data.ItemUse
import com.littleheroes.core.data.KidItem
import com.littleheroes.core.data.KidShop
import com.littleheroes.core.data.KidShopRepository
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.Treat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.util.UUID

/** The two halves of the shop. */
internal enum class ShopSide { Treats, Items }

/** Something short to say under the item, until the kid does something else. */
internal enum class ShopNote { Fed, NoConnection, TreatFailed, ItemFailed, UseFailed }

internal sealed interface ShopUiState {
    data object Loading : ShopUiState
    data object CantOpen : ShopUiState
    data class Open(
        val shop: KidShop,
        val side: ShopSide,
        /** Null shows every group. */
        val group: ItemGroup?,
        /** The items of [group]. */
        val items: List<KidItem>,
        val treat: Treat?,
        val item: KidItem?,
        val isBusy: Boolean,
        val note: ShopNote?,
    ) : ShopUiState
}

private data class Choices(
    val side: ShopSide = ShopSide.Treats,
    val group: ItemGroup? = null,
    val treatId: String? = null,
    val itemId: String? = null,
    val isBusy: Boolean = false,
    val note: ShopNote? = null,
)

@OptIn(ExperimentalCoroutinesApi::class)
internal class ShopViewModel(private val heroId: String, private val repository: KidShopRepository) : ViewModel() {
    private val choices = MutableStateFlow(Choices())
    private val opened = MutableStateFlow(0)

    /** Null while loading. */
    private val shop: StateFlow<Result<KidShop>?> = opened.flatMapLatest {
        repository.shop(heroId).map { Result.success(it) as Result<KidShop>? }
            .onStart { emit(null) }
            .catch { e -> if (e is HeroException) emit(Result.failure(e)) else throw e }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    val state: StateFlow<ShopUiState> = combine(shop, choices) { result, now ->
        when {
            result == null -> ShopUiState.Loading
            result.isFailure -> ShopUiState.CantOpen
            else -> open(result.getOrThrow(), now)
        }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), ShopUiState.Loading)

    private fun open(shop: KidShop, now: Choices): ShopUiState.Open {
        val items = shop.items.filter { now.group == null || it.group == now.group }
        return ShopUiState.Open(
            shop = shop, side = now.side, group = now.group, items = items,
            treat = shop.treats.find { it.id == now.treatId } ?: shop.treats.firstOrNull(),
            item = items.find { it.id == now.itemId } ?: items.firstOrNull(),
            isBusy = now.isBusy, note = now.note,
        )
    }

    fun tryAgain() = opened.update { it + 1 }

    fun show(side: ShopSide) = choices.update { it.copy(side = side, note = null) }

    fun filter(group: ItemGroup?) = choices.update { it.copy(group = group, note = null) }

    fun pick(treat: Treat) = choices.update { it.copy(treatId = treat.id, note = null) }

    fun pick(item: KidItem) = choices.update { it.copy(itemId = item.id, note = null) }

    fun ask(treat: Treat) = act("ask ${treat.id}", ShopNote.TreatFailed, { it.treat(treat.id)?.isWaiting != false }) { tryId ->
        choices.update { it.copy(treatId = treat.id) }
        repository.ask(heroId, treat, tryId)
    }

    fun buy(item: KidItem) = act("buy ${item.id}", ShopNote.ItemFailed, { now -> now.item(item.id)?.let { it.isOwned && it.left >= item.left } != false }) { tryId ->
        // "All" shows new things as they come in, so stay with this one.
        choices.update { it.copy(itemId = item.id) }
        repository.buy(heroId, item, tryId)
    }

    fun use(item: KidItem) = act(
        "use ${item.id}", ShopNote.UseFailed,
        { now -> now.item(item.id)?.let { it.isInUse || it.left != item.left } != false },
        if (item.use == ItemUse.Feed) ShopNote.Fed else null,
    ) { tryId -> repository.use(heroId, item, tryId) }

    /** One ID per thing the kid is trying to do. It is kept while the server may already have it, so nothing is paid twice. */
    private val tries = mutableMapOf<String, String>()

    private fun act(name: String, failed: ShopNote, isDone: (KidShop) -> Boolean, then: ShopNote? = null, action: suspend (String) -> Unit) {
        // A second tap can arrive before the button is redrawn.
        if (choices.value.isBusy) return
        choices.update { it.copy(isBusy = true, note = null) }
        viewModelScope.launch {
            val note = try {
                action(tries.getOrPut(name) { UUID.randomUUID().toString() })
                tries.remove(name)
                // Until the new balance is here, the button would offer the same thing again.
                withTimeoutOrNull(5_000) { shop.first { it?.getOrNull()?.let(isDone) == true } }
                then
            } catch (e: HeroException) {
                if (e.reason == Reason.Offline) {
                    ShopNote.NoConnection
                } else {
                    if (e.reason != Reason.Unknown) tries.remove(name)
                    failed
                }
            }
            choices.update { it.copy(isBusy = false, note = note) }
        }
    }

    private fun KidShop.treat(id: String) = treats.find { it.id == id }
    private fun KidShop.item(id: String) = items.find { it.id == id }

    companion object {
        fun factory(heroId: String, repository: KidShopRepository): ViewModelProvider.Factory = viewModelFactory {
            initializer { ShopViewModel(heroId, repository) }
        }
    }
}
