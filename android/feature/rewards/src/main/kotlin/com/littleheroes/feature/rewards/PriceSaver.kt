package com.littleheroes.feature.rewards

import com.littleheroes.core.data.FamilyReward
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.RewardsRepository
import com.littleheroes.core.data.ShopItem
import com.littleheroes.core.data.ShopItemKind
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull

/** The most the server stores for any price. */
internal const val MAX_PRICE = 100_000L

/** The web's limit for gear. */
internal const val MAX_GEAR_PRICE = 5_000L

/** Something with a price a parent can change. */
internal sealed interface Priced {
    /** Unique across rewards and every kind of shop item. */
    val key: String
    val title: String
    val price: Long
    val maxPrice: Long

    data class Reward(val reward: FamilyReward) : Priced {
        override val key get() = "Reward:${reward.id}"
        override val title get() = reward.title
        override val price get() = reward.costPoints
        override val maxPrice get() = MAX_PRICE
    }

    data class Shop(val item: ShopItem) : Priced {
        override val key get() = "${item.kind}:${item.id}"
        override val title get() = item.title
        override val price get() = item.costCoins
        override val maxPrice get() = if (item.kind == ShopItemKind.Gear) MAX_GEAR_PRICE else MAX_PRICE
    }
}

/** The whole number in [text], or null when it isn't a price from 1 to [max]. */
internal fun parsePrice(text: String, max: Long): Long? = text.trim().toLongOrNull()?.takeIf { it in 1..max }

internal data class Problem(val reason: Reason, val serverMessage: String?)

internal fun HeroException.toProblem() = Problem(reason, serverMessage)

/** A price on its way to the server. Compared by identity, so an older save can't end a newer edit. */
internal class PriceEdit(val price: Long)

internal data class PriceWork(
    val edits: Map<String, PriceEdit> = emptyMap(),
    val problems: Map<String, Problem> = emptyMap(),
)

/**
 * Joins quick price changes into one save. It outlives the screens, so a save goes on after the
 * parent leaves, and saves for one item stay in order when they come back. Main thread only.
 */
internal class PriceSaver(private val repository: RewardsRepository, private val scope: CoroutineScope) {
    private val _work = MutableStateFlow(PriceWork())
    val work: StateFlow<PriceWork> = _work.asStateFlow()

    private class Waiting(val item: Priced, val edit: PriceEdit, val timer: Job)

    private val waiting = mutableMapOf<String, Waiting>()
    private val turns = mutableMapOf<String, Mutex>()
    private val saved = MutableStateFlow(emptyMap<String, Long>())

    /** Tells the saver what the family's list says now. */
    fun onLive(items: List<Priced>) = saved.update { it + items.associate { item -> item.key to item.price } }

    fun change(item: Priced, price: Long) {
        val edit = PriceEdit(price)
        _work.update { PriceWork(it.edits + (item.key to edit), it.problems - item.key) }
        waiting.remove(item.key)?.timer?.cancel()
        val timer = scope.launch {
            delay(PAUSE_MS)
            waiting.remove(item.key)
            save(item, edit)
        }
        waiting[item.key] = Waiting(item, edit, timer)
    }

    /** Saves every waiting change now. */
    fun flush() {
        val all = waiting.values.toList()
        waiting.clear()
        all.forEach {
            it.timer.cancel()
            scope.launch { save(it.item, it.edit) }
        }
    }

    /** The item was removed, so there is nothing left to save or report. */
    fun forget(key: String) {
        waiting.remove(key)?.timer?.cancel()
        _work.update { PriceWork(it.edits - key, it.problems - key) }
    }

    private suspend fun save(item: Priced, edit: PriceEdit) {
        turns.getOrPut(item.key) { Mutex() }.withLock {
            if (!isLatest(item, edit)) return
            try {
                when (item) {
                    is Priced.Reward -> repository.setRewardCost(item.reward.id, edit.price)
                    is Priced.Shop -> repository.setShopItemCost(item.item, edit.price)
                }
            } catch (e: HeroException) {
                finish(item, edit, e.toProblem())
                return
            }
        }
        // The list can lag behind the answer. Until it catches up it would show the old price again.
        withTimeoutOrNull(CATCH_UP_MS) { saved.first { it[item.key] == edit.price } }
        finish(item, edit, problem = null)
    }

    private fun isLatest(item: Priced, edit: PriceEdit) = _work.value.edits[item.key] === edit

    private fun finish(item: Priced, edit: PriceEdit, problem: Problem?) {
        if (!isLatest(item, edit)) return
        _work.update {
            PriceWork(it.edits - item.key, if (problem == null) it.problems else it.problems + (item.key to problem))
        }
    }

    companion object {
        const val PAUSE_MS = 800L
        const val CATCH_UP_MS = 5_000L

        private val savers = mutableMapOf<RewardsRepository, PriceSaver>()

        /** One per repository, and the app has one repository. */
        fun of(repository: RewardsRepository): PriceSaver = savers.getOrPut(repository) {
            PriceSaver(repository, CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate))
        }
    }
}
