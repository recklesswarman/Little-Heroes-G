package com.littleheroes.feature.inbox

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.ItemAnswer
import com.littleheroes.core.data.ItemSeries
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.SeriesGlance
import com.littleheroes.core.data.ShopPart
import com.littleheroes.core.data.WeeklyItem
import com.littleheroes.core.data.WeeklyItemsRepository
import com.littleheroes.core.data.WeeklySettings
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.LocalDate

/** Why something didn't work, and what the server said about it. */
internal data class Trouble(val reason: Reason, val serverMessage: String? = null)

internal data class WeeklyState(
    val settings: WeeklySettings = WeeklySettings(),
    val glance: SeriesGlance? = null,
    /** Null until it is loaded. */
    val series: ItemSeries? = null,
    /** Why it can't be loaded. */
    val cantLoad: Trouble? = null,
    val problem: Trouble? = null,
    /** Items whose answer or change is on its way. */
    val busy: Set<ShopPart> = emptySet(),
    val remaking: ShopPart? = null,
    val savingTheme: Boolean = false,
    /** The parent closed the PIN screen, so there is nothing to show. */
    val isClosed: Boolean = false,
) {
    val toCheck: List<WeeklyItem> get() = series?.items.orEmpty().filter { it.answer == ItemAnswer.Waiting }
}

/** One week's new items: the theme, and then the checking. */
internal class WeeklyViewModel(
    private val services: HeroServices,
    private val week: LocalDate,
    /** Outlives the page, so leaving it doesn't cut an answer off. */
    private val scope: CoroutineScope = sendScope,
) : ViewModel() {
    private val work = MutableStateFlow(WeeklyState())

    /** Prices that the server doesn't have yet. */
    private val newPrices = mutableMapOf<ShopPart, Int>()

    /** One at a time, so that a new price is there before the item goes in the shop. */
    private val turn = Mutex()
    private var isLoading = false

    val state: StateFlow<WeeklyState> = combine(work, services.weeklyItems.overview.keepTrying()) { now, overview ->
        val seen = overview.value
        now.copy(settings = seen?.settings ?: now.settings, glance = seen?.series?.find { it.week == week })
    }.stateIn(viewModelScope, WhileShown, WeeklyState())

    fun load() {
        if (isLoading) return
        isLoading = true
        work.update { it.copy(cantLoad = null, isClosed = false) }
        viewModelScope.launch {
            try {
                val series = services.weeklyItems.series(week)
                work.update { it.copy(series = series) }
            } catch (e: HeroException) {
                work.update { if (e.reason == Reason.Cancelled) it.copy(isClosed = it.series == null) else it.copy(cantLoad = e.trouble()) }
            } finally {
                isLoading = false
            }
        }
    }

    /** Null is "Surprise me". */
    fun setTheme(theme: String?, onCancelled: () -> Unit = {}, onSet: () -> Unit) {
        if (work.value.savingTheme) return
        work.update { it.copy(savingTheme = true, problem = null) }
        viewModelScope.launch {
            try {
                services.weeklyItems.setTheme(week, theme)
                work.update { it.copy(series = ItemSeries(week, theme, isSurprise = theme == null, trying = 0, leftOut = 0, items = emptyList())) }
                onSet()
            } catch (e: HeroException) {
                report(e)
                if (e.reason == Reason.Cancelled) onCancelled()
            } finally {
                work.update { it.copy(savingTheme = false) }
            }
        }
    }

    fun answer(items: List<WeeklyItem>, approve: Boolean) = send(items.map { it.part }) { open ->
        sendPrices(open)
        // As they are now: a price may just have been changed.
        val answers = services.weeklyItems.answer(week, items.filter { it.part in open }, approve)
        change { item -> answers[item.part]?.let { item.copy(answer = it) } ?: item }
    }

    /** Shows at once. The server gets it when the parent leaves the item or answers it. */
    fun setPrice(item: WeeklyItem, price: Int) {
        val next = price.coerceIn(1, WeeklyItemsRepository.MAX_PRICE)
        newPrices[item.part] = next
        change { if (it.part == item.part) it.copy(price = next) else it }
    }

    fun savePrice(item: WeeklyItem) {
        if (item.part in newPrices) send(listOf(item.part)) { sendPrices(it) }
    }

    fun setWords(item: WeeklyItem, name: String, story: String, onSaved: () -> Unit) = send(listOf(item.part)) {
        sendPrices(it)
        show(services.weeklyItems.change(week, item, name.trim(), story.trim(), item.price))
        onSaved()
    }

    fun makeAgain(item: WeeklyItem) {
        if (work.value.remaking != null) return
        work.update { it.copy(remaking = item.part, problem = null) }
        scope.launch {
            try {
                show(services.weeklyItems.makeAgain(week, item))
            } catch (e: HeroException) {
                report(e)
                // A try that didn't work out counts too.
                if (e.reason == Reason.Refused) change { if (it.part == item.part) it.copy(remakesLeft = (it.remakesLeft - 1).coerceAtLeast(0)) else it }
            } finally {
                work.update { it.copy(remaking = null) }
            }
        }
    }

    fun closeProblem() = work.update { it.copy(problem = null) }

    private fun send(parts: List<ShopPart>, action: suspend (List<ShopPart>) -> Unit) {
        val open = parts - work.value.busy
        if (open.isEmpty()) return
        work.update { it.copy(busy = it.busy + open, problem = null) }
        scope.launch {
            try {
                turn.withLock { action(open) }
            } catch (e: HeroException) {
                report(e)
                newPrices -= open.toSet()
                // Another phone may have answered. What the server has is right.
                if (e.reason == Reason.Refused || e.reason == Reason.NoLongerThere) load()
            } finally {
                work.update { it.copy(busy = it.busy - open.toSet()) }
            }
        }
    }

    private suspend fun sendPrices(parts: List<ShopPart>) {
        for (part in parts) {
            val price = newPrices[part] ?: continue
            val item = work.value.series?.items?.find { it.part == part } ?: continue
            // The name and story stay, and only the price is sent.
            show(services.weeklyItems.change(week, item.copy(price = 0), item.name, item.story, price))
            newPrices.remove(part, price)
        }
    }

    /** The server's item, with the picture this device has when it sends none. */
    private fun show(item: WeeklyItem) = change { if (it.part == item.part) item.copy(picture = item.picture ?: it.picture, price = newPrices[item.part] ?: item.price) else it }

    private fun change(each: (WeeklyItem) -> WeeklyItem) = work.update { now -> now.copy(series = now.series?.let { it.copy(items = it.items.map(each)) }) }

    /** The parent closing the PIN screen is no problem to report. */
    private fun report(e: HeroException) {
        if (e.reason != Reason.Cancelled) work.update { it.copy(problem = e.trouble()) }
    }

    companion object {
        fun factory(services: HeroServices, week: LocalDate): ViewModelProvider.Factory = viewModelFactory {
            initializer { WeeklyViewModel(services, week) }
        }
    }
}

internal fun HeroException.trouble() = Trouble(reason, serverMessage)
