package com.littleheroes.feature.rewards

import com.littleheroes.core.data.FamilyReward
import com.littleheroes.core.data.GearBonus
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

/** The web's limit for a gear bonus, in percent. */
internal const val MAX_BONUS = 200L

/** Something with a price a parent can change. */
internal sealed interface Priced {
    /** Unique across rewards and every kind of shop item. */
    val key: String
    val title: String
    val price: Long
    val maxPrice: Long

    /** The kids it is for. Empty means every kid. */
    val heroIds: Set<String> get() = emptySet()

    /** Null for anything but gear, and for gear with a bonus this app doesn't know. */
    val bonus: GearBonus? get() = null

    data class Reward(val reward: FamilyReward) : Priced {
        override val key get() = "Reward:${reward.id}"
        override val title get() = reward.title
        override val price get() = reward.costPoints
        override val maxPrice get() = MAX_PRICE
        override val heroIds get() = reward.heroIds
    }

    data class Shop(val item: ShopItem) : Priced {
        override val key get() = "${item.kind}:${item.id}"
        override val title get() = item.title
        override val price get() = item.costCoins
        override val maxPrice get() = if (item.kind == ShopItemKind.Gear) MAX_GEAR_PRICE else MAX_PRICE
        override val bonus get() = item.bonus
    }
}

/** The whole number in [text], or null when it isn't one from [min] to [max]. */
internal fun parseWhole(text: String, min: Long, max: Long): Long? = text.trim().toLongOrNull()?.takeIf { it in min..max }

internal fun parsePrice(text: String, max: Long): Long? = parseWhole(text, 1, max)

internal data class Problem(val reason: Reason, val serverMessage: String?)

internal fun HeroException.toProblem() = Problem(reason, serverMessage)

/** What a parent can change on an item. Each saves on its own. */
internal enum class Field { Price, Kids, Bonus }

internal sealed interface Change {
    val field: Field

    data class Price(val amount: Long) : Change {
        override val field get() = Field.Price
    }

    data class Kids(val heroIds: Set<String>) : Change {
        override val field get() = Field.Kids
    }

    data class Bonus(val bonus: GearBonus) : Change {
        override val field get() = Field.Bonus
    }
}

internal data class ChangeKey(val item: String, val field: Field)

/** A change on its way to the server. Compared by identity, so an older save can't end a newer edit. */
internal class Edit(val change: Change)

internal data class Work(
    val edits: Map<ChangeKey, Edit> = emptyMap(),
    val problems: Map<ChangeKey, Problem> = emptyMap(),
    /** Saved since the item's page opened. */
    val saved: Set<ChangeKey> = emptySet(),
) {
    private fun edited(item: Priced, field: Field) = edits[ChangeKey(item.key, field)]?.change

    // What the parent last chose, or else what the family's list says.
    fun price(item: Priced) = (edited(item, Field.Price) as? Change.Price)?.amount ?: item.price
    fun heroIds(item: Priced) = (edited(item, Field.Kids) as? Change.Kids)?.heroIds ?: item.heroIds
    fun bonus(item: Priced) = (edited(item, Field.Bonus) as? Change.Bonus)?.bonus ?: item.bonus
}

/**
 * Joins quick changes into one save. It outlives the screens, so a save goes on after the
 * parent leaves, and saves for one item stay in order when they come back. Main thread only.
 */
internal class ChangeSaver(private val repository: RewardsRepository, private val scope: CoroutineScope) {
    private val _work = MutableStateFlow(Work())
    val work: StateFlow<Work> = _work.asStateFlow()

    private class Waiting(val item: Priced, val edit: Edit, val timer: Job)

    private val waiting = mutableMapOf<ChangeKey, Waiting>()

    /** One per item, not per field: the server may store an item as a whole. */
    private val turns = mutableMapOf<String, Mutex>()
    private val saved = MutableStateFlow(emptyMap<ChangeKey, Change>())

    /** Tells the saver what the family's list says now. */
    fun onLive(items: List<Priced>) = saved.update { before ->
        before + items.flatMap { item ->
            listOfNotNull(Change.Price(item.price), Change.Kids(item.heroIds), item.bonus?.let(Change::Bonus))
                .map { ChangeKey(item.key, it.field) to it }
        }
    }

    fun change(item: Priced, change: Change) {
        val key = ChangeKey(item.key, change.field)
        val edit = Edit(change)
        _work.update { Work(it.edits + (key to edit), it.problems - key, it.saved - key) }
        waiting.remove(key)?.timer?.cancel()
        val timer = scope.launch {
            delay(PAUSE_MS)
            waiting.remove(key)
            save(item, key, edit)
        }
        waiting[key] = Waiting(item, edit, timer)
    }

    /** Saves every waiting change now. */
    fun flush() {
        val all = waiting.toMap()
        waiting.clear()
        all.forEach { (key, it) ->
            it.timer.cancel()
            scope.launch { save(it.item, key, it.edit) }
        }
    }

    /** The item was removed, so there is nothing left to save or report. */
    fun forget(item: String) {
        Field.entries.forEach { waiting.remove(ChangeKey(item, it))?.timer?.cancel() }
        _work.update { work ->
            Work(work.edits.filterKeys { it.item != item }, work.problems.filterKeys { it.item != item }, work.saved.filterTo(mutableSetOf()) { it.item != item })
        }
    }

    /** The item's page closed, so the next visit doesn't start with an old "Saved". */
    fun closed(item: String) = _work.update { work -> work.copy(saved = work.saved.filterTo(mutableSetOf()) { it.item != item }) }

    /** Drops the item's changes, waits for one that is being sent, and runs [remove] before any later one. */
    suspend fun remove(item: String, remove: suspend () -> Unit) {
        forget(item)
        turns.getOrPut(item) { Mutex() }.withLock { remove() }
    }

    private suspend fun save(item: Priced, key: ChangeKey, edit: Edit) {
        turns.getOrPut(item.key) { Mutex() }.withLock {
            if (!isLatest(key, edit)) return
            try {
                send(item, edit.change)
            } catch (e: HeroException) {
                finish(key, edit, e.toProblem())
                return
            }
        }
        // The list can lag behind the answer. Until it catches up it would show the old value again.
        withTimeoutOrNull(CATCH_UP_MS) { saved.first { it[key] == edit.change } }
        finish(key, edit, problem = null)
    }

    private suspend fun send(item: Priced, change: Change) = when (item) {
        is Priced.Reward -> when (change) {
            is Change.Price -> repository.setRewardCost(item.reward.id, change.amount)
            is Change.Kids -> repository.setRewardHeroes(item.reward.id, change.heroIds)
            is Change.Bonus -> error("Rewards have no bonus")
        }
        is Priced.Shop -> when (change) {
            is Change.Price -> repository.setShopItemCost(item.item, change.amount)
            is Change.Bonus -> repository.setGearBonus(item.item, change.bonus)
            is Change.Kids -> error("Shop items are for every kid")
        }
    }

    private fun isLatest(key: ChangeKey, edit: Edit) = _work.value.edits[key] === edit

    private fun finish(key: ChangeKey, edit: Edit, problem: Problem?) {
        if (!isLatest(key, edit)) return
        _work.update {
            if (problem == null) Work(it.edits - key, it.problems, it.saved + key) else Work(it.edits - key, it.problems + (key to problem), it.saved)
        }
    }

    companion object {
        const val PAUSE_MS = 800L
        const val CATCH_UP_MS = 5_000L

        private val savers = mutableMapOf<RewardsRepository, ChangeSaver>()

        /** One per repository, and the app has one repository. */
        fun of(repository: RewardsRepository): ChangeSaver = savers.getOrPut(repository) {
            ChangeSaver(repository, CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate))
        }
    }
}
