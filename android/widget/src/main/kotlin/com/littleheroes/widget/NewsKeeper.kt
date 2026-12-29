package com.littleheroes.widget

import com.littleheroes.core.data.Account
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.KidToday
import com.littleheroes.core.data.Player
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import java.security.MessageDigest
import java.time.Instant
import kotlin.time.Duration.Companion.seconds

/**
 * Keeps [WidgetStore] in step with the app's own data for as long as [follow] runs: while the app is open,
 * and for a moment when an alert arrives or now and then in the background.
 */
internal class NewsKeeper(
    private val services: HeroServices,
    private val store: WidgetStore,
    /** Whether there is a parent's widget. Without one, nothing about the requests is kept on this device. */
    private val hasParentWidget: () -> Boolean,
    /** The same for the fridge widget. Unless told, what is there says so. */
    private val hasFridgeWidget: () -> Boolean = { store.news.value.fridge != null },
    private val now: () -> Instant = Instant::now,
) {
    suspend fun follow(): Unit = coroutineScope {
        launch { services.homeScreen.online.collect { online -> if (!online) store.change { it.copy(isLive = false) } } }
        services.account.account.collectLatest { account ->
            when (account) {
                // Not known yet, or no connection. What is there stays, and says how old it is.
                Account.Loading, is Account.CantLoad -> Unit
                Account.SignedOut, is Account.NoHousehold -> forget()
                is Account.Ready -> followFamily(account)
            }
        }
    }

    /** Nothing about the family may stay. Only the kind of device does, which says nothing about them. */
    private fun forget() = store.change { WidgetNews(isParentDevice = it.isParentDevice) }

    private suspend fun followFamily(account: Account.Ready): Unit = coroutineScope {
        val family = nameless("${account.uid} ${account.householdCode}")
        store.change { if (it.family == family) it else WidgetNews(family, it.isParentDevice) }
        launch {
            store.news.map { it.chosen.values.toSet() }.distinctUntilChanged().collectLatest { kids ->
                store.change { news -> news.copy(kids = news.kids.filterKeys { it in kids }) }
                coroutineScope { kids.forEach { launch { followKid(it) } } }
            }
        }
        launch {
            store.news.map { it.isParentDevice }.distinctUntilChanged().collectLatest { isParentDevice ->
                if (!isParentDevice && hasFridgeWidget()) followFridge() else store.change { it.copy(fridge = null) }
            }
        }
        store.news.map { it.isParentDevice && account.isParent }.distinctUntilChanged().collectLatest { isParent ->
            if (isParent && hasParentWidget()) followRequests() else store.change { it.copy(parent = null) }
        }
    }

    private suspend fun followKid(kidId: String) = combine(services.homeScreen.kid(kidId), services.homeScreen.online, ::Pair)
        .keepTrying()
        .collect { (today, online) ->
            store.change { news ->
                val before = news.kids[kidId]
                when {
                    kidId !in news.chosen.values -> news
                    today == null -> news.copy(kids = news.kids - kidId)
                    online -> news.copy(kids = news.kids + (kidId to today.toNews(now())), isLive = true)
                    // Without a connection only this device's own changes are new.
                    else -> news.copy(kids = news.kids + (kidId to today.toNews(before?.let { Instant.ofEpochMilli(it.seenAt) } ?: now())), isLive = false)
                }
            }
        }

    /** Whoever plays on this tablet, and nobody else. */
    @OptIn(ExperimentalCoroutinesApi::class)
    private suspend fun followFridge() = services.kid.players.player.flatMapLatest<Player, Pair<KidToday?, Boolean>> { player ->
        when (player) {
            Player.Loading -> emptyFlow()
            // Also said for a moment while the kids arrive. Only when it stays so has nobody been picked.
            is Player.Nobody -> flow {
                delay(NOBODY)
                emit(null to services.homeScreen.online.value)
            }
            is Player.Playing -> combine(services.homeScreen.kid(player.kid.id), services.homeScreen.online, ::Pair)
        }
    }
        .keepTrying()
        .collectLatest { (today, online) ->
            // The copy on this device. Only [askForPlans] asks for more.
            val plans = today?.let { services.fridge.look(it.kid.id, mayAsk = false) }?.toPlans()
            store.change { news ->
                val before = news.fridge?.takeIf { it.kidId == today?.kid?.id }
                val seenAt = before?.takeIf { !online }?.let { Instant.ofEpochMilli(it.kid.seenAt) } ?: now()
                news.copy(fridge = today?.toFridge(seenAt, plans), isLive = online)
            }
        }

    /** Can take half a minute, and must not be cut short: the next time is an hour later. */
    suspend fun askForPlans() {
        val kidId = store.news.value.fridge?.kidId ?: return
        val plans = services.fridge.look(kidId)?.toPlans()
        store.change { news -> if (news.fridge?.kidId == kidId) news.copy(fridge = news.fridge.copy(plans = plans)) else news }
    }

    private suspend fun followRequests() = combine(services.inbox.requests, services.family.kids, services.homeScreen.online, ::Triple)
        .keepTrying()
        .collect { (requests, kids, online) ->
            store.change { news ->
                val seenAt = if (online) now().toEpochMilli() else news.parent?.seenAt ?: now().toEpochMilli()
                news.copy(parent = ParentNews(requests.map { it.toNews(kids) }, seenAt), isLive = online)
            }
        }

    /** A device that was logged out elsewhere is refused. The account then says so, and that is what counts. */
    private fun <T> Flow<T>.keepTrying() = catch { awaitCancellation() }
}

private val NOBODY = 1.seconds

private fun nameless(text: String): String =
    MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).take(8).joinToString("") { "%02x".format(it) }
