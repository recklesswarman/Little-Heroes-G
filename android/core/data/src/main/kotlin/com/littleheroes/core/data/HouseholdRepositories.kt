package com.littleheroes.core.data

import com.littleheroes.core.contract.LedgerIds
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.filterNot
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.shareIn
import kotlinx.coroutines.flow.transform
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.CoroutineContext

internal const val DEFAULT_STOP_TIMEOUT_MILLIS = 5_000L

private const val REWARDS = "realLifeRewards"

/** Only the gear a parent changed. See [withShopItem]. */
private const val GEAR = "digitalGear"
private const val THEMES = "profileThemes"

/** Test hooks for verifying single-parse behavior per snapshot update. */
internal var onKidParsed: (() -> Unit)? = null
internal var onShopItemsParsed: (() -> Unit)? = null

private sealed interface SharedValue<out T> {
    data object Cleared : SharedValue<Nothing>
    data class Value<T>(val value: T) : SharedValue<T>
    data class Failed(val error: Throwable) : SharedValue<Nothing>
}

private data class HouseholdScoped<T>(val uid: String, val householdCode: String, val value: T)

/**
 * Follows the household this device is in and shares the active stream across collectors.
 * Emits nothing while there is no household, clears replay on sign-out or household switch,
 * and propagates upstream errors without permanently cancelling the shared coroutine.
 */
@OptIn(ExperimentalCoroutinesApi::class)
internal fun <T> StateFlow<Account>.sharedLive(
    scope: CoroutineScope,
    stopTimeoutMillis: Long,
    watch: (Account.Ready) -> Flow<T>,
): Flow<T> {
    val shared: SharedFlow<SharedValue<T>> = map { it as? Account.Ready }
        .distinctUntilChanged { old, new -> old?.uid == new?.uid && old?.householdCode == new?.householdCode }
        .flatMapLatest { ready ->
            if (ready == null) {
                flowOf(SharedValue.Cleared)
            } else {
                watch(ready)
                    .distinctUntilChanged()
                    .map<T, SharedValue<T>> { SharedValue.Value(it) }
                    .catch { emit(SharedValue.Failed(it)) }
                    .onStart { emit(SharedValue.Cleared) }
            }
        }
        .shareIn(
            scope = scope,
            started = SharingStarted.WhileSubscribed(
                stopTimeoutMillis = stopTimeoutMillis,
                replayExpirationMillis = 0L,
            ),
            replay = 1,
        )

    return shared.transform { item ->
        when (item) {
            SharedValue.Cleared -> Unit
            is SharedValue.Value -> emit(item.value)
            is SharedValue.Failed -> throw item.error
        }
    }
}

/**
 * Shared household-scoped base streams for paths read by multiple repositories or repository flows.
 * Uses a 0ms stop timeout because downstream repository flows own the subscriber grace period.
 */
internal class HouseholdStreams(
    documents: Documents,
    account: StateFlow<Account>,
    scope: CoroutineScope,
) {
    private val sharedWallets: Flow<HouseholdScoped<Seen<List<Doc>>>> =
        account.sharedLive(scope, stopTimeoutMillis = 0L) { ready ->
            documents.watchAll("households/${ready.householdCode}/wallets")
                .map { HouseholdScoped(ready.uid, ready.householdCode, it) }
        }

    private val sharedHousehold: Flow<HouseholdScoped<Seen<Fields?>>> =
        account.sharedLive(scope, stopTimeoutMillis = 0L) { ready ->
            documents.watch("households/${ready.householdCode}", REWARDS, GEAR, THEMES)
                .map { HouseholdScoped(ready.uid, ready.householdCode, it) }
        }

    fun wallets(ready: Account.Ready): Flow<Seen<List<Doc>>> = sharedWallets
        .filter { it.uid == ready.uid && it.householdCode == ready.householdCode }
        .map { it.value }

    /** The server keeps a removed kid's profile, and marks only the wallet. */
    fun removedKids(ready: Account.Ready): Flow<Seen<Set<String>>> = wallets(ready)
        .map { all -> Seen<Set<String>>(all.value.filter { it.fields["archived"] == true }.mapTo(mutableSetOf()) { it.id }, all.fromCache) }
        .distinctUntilChanged()

    fun household(ready: Account.Ready): Flow<Seen<Fields?>> = sharedHousehold
        .filter { it.uid == ready.uid && it.householdCode == ready.householdCode }
        .map { it.value }
}

/**
 * Reads a list, but keeps back an empty one that only the cache knows of. That one means "not
 * loaded yet", and a screen would say there is nothing to do.
 */
internal fun <T> Flow<Seen<List<Doc>>>.list(read: (List<Doc>) -> List<T>): Flow<List<T>> =
    map { Seen(read(it.value), it.fromCache) }.known()

private fun <T> Flow<Seen<List<T>>>.known(): Flow<List<T>> =
    filterNot { it.value.isEmpty() && it.fromCache }.map { it.value }

internal class HouseholdFamily(
    documents: Documents,
    account: StateFlow<Account>,
    streams: HouseholdStreams,
    scope: CoroutineScope,
    stopTimeoutMillis: Long = DEFAULT_STOP_TIMEOUT_MILLIS,
) : FamilyRepository {
    // The web app keeps the order of the documents too.
    override val kids = account.sharedLive(scope, stopTimeoutMillis) { home ->
        combine(documents.watchAll("households/${home.householdCode}/heroes"), streams.removedKids(home)) { heroes, removed ->
            Seen(heroes.value.filter { it.id !in removed.value }, heroes.fromCache || removed.fromCache)
        }.list { docs ->
            docs.map { doc ->
                onKidParsed?.invoke()
                doc.toKid()
            }
        }
    }

    override val wallets = account.sharedLive(scope, stopTimeoutMillis) { home ->
        streams.wallets(home).list { docs ->
            docs.filter { it.fields["archived"] != true }.map { it.toWallet() }
        }.map { wallets -> wallets.associateBy { it.heroId } }
    }
}

private const val RECENT_MESSAGES = 10L
private const val MAX_MESSAGE_WINDOW = 300L

/** The kids' own messages are in the same collection, and mustn't push a parent's off the list. */
private const val ROOM_FOR_KIDS_OWN = 40L
private const val RECENT_FROM_KIDS = 100L

internal fun messageWindowLimit(kidCount: Int): Long =
    ((kidCount.coerceAtLeast(1) + 1) * RECENT_MESSAGES).coerceAtMost(MAX_MESSAGE_WINDOW)

internal class HouseholdInbox(
    documents: Documents,
    private val account: StateFlow<Account>,
    streams: HouseholdStreams,
    private val kids: Flow<List<Kid>>,
    private val ledger: Ledger,
    private val session: ParentSession,
    private val now: () -> Instant,
    scope: CoroutineScope,
    stopTimeoutMillis: Long = DEFAULT_STOP_TIMEOUT_MILLIS,
) : InboxRepository {
    /** The mark goes at once. The server's copy follows. */
    private val seenHere = MutableStateFlow(emptySet<String>())

    override val requests = account.sharedLive(scope, stopTimeoutMillis) { home ->
        val path = "households/${home.householdCode}"
        // A removed kid's points are gone, so the server can't answer their requests any more.
        combine(documents.watchAll("$path/approval_requests", "status" to "pending"), streams.removedKids(home)) { docs, removed ->
            Seen(docs.value.mapNotNull { it.toRequest() }.filter { it.heroId !in removed.value }, docs.fromCache || removed.fromCache)
        }.known().map { all -> all.sortedBy { it.createdAt } }
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    override val messages = account.sharedLive(scope, stopTimeoutMillis) { home ->
        val path = "households/${home.householdCode}"
        kids
            .map { activeKids -> messageWindowLimit(activeKids.size) + ROOM_FOR_KIDS_OWN }
            .distinctUntilChanged()
            .flatMapLatest { limit ->
                documents.watchAll("$path/kid_messages", orderBy = "sentAt" to true, limit = limit)
                    .list { docs -> docs.mapNotNull { it.toMessage(now(), home.uid) }.sortedByDescending { it.sentAt } }
            }
    }.combine(seenHere) { all, seen -> all.map { if (it.id in seen) it.copy(isReplyNew = false) else it } }

    override val fromKids = account.sharedLive(scope, stopTimeoutMillis) { home ->
        documents.watchAll("households/${home.householdCode}/kid_messages", "toParent" to true, "sentAt" to true, RECENT_FROM_KIDS)
            .list { docs -> docs.mapNotNull { it.toHeroMessage(now(), home.uid) }.sortedByDescending { it.sentAt } }
    }.combine(seenHere) { all, seen -> all.map { if (it.id in seen) it.copy(isNew = false) else it } }

    override val missed = account.sharedLive(scope, stopTimeoutMillis) { home ->
        val path = "households/${home.householdCode}"
        combine(documents.watchAll("$path/missed_chores", "status" to "open"), streams.removedKids(home)) { docs, removed ->
            Seen(docs.value.mapNotNull { it.toMissedChore(now()) }.filter { it.heroId !in removed.value }, docs.fromCache || removed.fromCache)
        }.known().map { all -> all.sortedBy { it.doneAt } }
    }

    override suspend fun countMissed(chore: MissedChore) {
        session.withParent(WaitingTask(ParentTask.Approve, chore.title)) { answerMissed(chore, "countMissedChore") }
    }

    /** Like saying no to a request: it never pays, so a parent's own account needs no PIN. */
    override suspend fun removeMissed(chore: MissedChore) {
        try {
            answerMissed(chore, "removeMissedChore")
        } catch (e: HeroException) {
            if (!e.isSessionEnded) throw e
            session.withParent(WaitingTask(ParentTask.Reject, chore.title)) { answerMissed(chore, "removeMissedChore") }
        }
    }

    private suspend fun answerMissed(chore: MissedChore, action: String) = ledger.run(account.ready().householdCode, action, "key" to chore.id)

    override suspend fun approve(request: ApprovalRequest, more: Int) = when (request.kind) {
        RequestKind.Chore -> answer("approved") { pay(request, more, "approveTaskPoints") }
        RequestKind.Reward -> answer("captured", "approved") { pay(request, more, "approveReward") }
    }

    override suspend fun reject(request: ApprovalRequest, more: Int) = when (request.kind) {
        RequestKind.Chore -> answer("rejected") { refuse(request, more, "rejectTask") }
        RequestKind.Reward -> answer("voided", "rejected") { refuse(request, more, "rejectReward") }
    }

    private suspend fun pay(request: ApprovalRequest, more: Int, action: String) {
        session.withParent(WaitingTask(ParentTask.Approve, request.title, more)) { send(request, action) }
    }

    /** Saying no never pays, so a parent's own account needs no PIN for it. A shared tablet still does. */
    private suspend fun refuse(request: ApprovalRequest, more: Int, action: String) {
        try {
            send(request, action)
        } catch (e: HeroException) {
            if (!e.isSessionEnded) throw e
            session.withParent(WaitingTask(ParentTask.Reject, request.title, more)) { send(request, action) }
        }
    }

    private suspend fun send(request: ApprovalRequest, action: String) = ledger.run(account.ready().householdCode, action, "requestId" to request.id)

    private suspend fun answer(vararg sameAnswer: String, send: suspend () -> Unit) {
        try {
            send()
        } catch (e: HeroException) {
            // Someone else gave the same answer a moment earlier, which is what was asked for.
            if (e.earlierAnswer !in sameAnswer) throw e
        }
    }

    override suspend fun sendMessage(heroId: String?, text: String, clientId: String): Instant? =
        sendToKid("clientUuid" to clientId, "text" to text.trim(), "heroId" to heroId)

    override suspend fun sendVoice(heroId: String?, audio: ByteArray, clientId: String): Instant? =
        sendToKid("clientUuid" to clientId, "audio" to audio.toBase64(), "heroId" to heroId)

    private suspend fun sendToKid(vararg message: Pair<String, Any?>): Instant? {
        val code = account.ready().householdCode
        return session.withParent(WaitingTask(ParentTask.SendMessage)) { ledger.run(code, "sendKidMessage", *message) }.time("alertWaitsUntil")
    }

    /** Listening pays nothing, so a parent's own account needs no PIN for it. A shared tablet still does. */
    override suspend fun recording(messageId: String): ByteArray {
        val code = account.ready().householdCode
        return try {
            ledger.run(code, "getVoiceMessage", "messageId" to messageId)
        } catch (e: HeroException) {
            if (!e.isSessionEnded) throw e
            session.withParent(WaitingTask(ParentTask.HearMessage)) { ledger.run(code, "getVoiceMessage", "messageId" to messageId) }
        }.recording()
    }

    override suspend fun markSeen(messageIds: List<String>) {
        val new = messageIds.filter { it !in seenHere.value }.take(MAX_IDS)
        if (new.isEmpty()) return
        seenHere.update { it + new }
        try {
            ledger.run(account.ready().householdCode, "markMessagesSeen", "messageIds" to new)
        } catch (_: HeroException) {
            seenHere.update { it - new.toSet() }
        }
    }

    override suspend fun deleteMessages(messageIds: List<String>) {
        val code = account.ready().householdCode
        session.withParent(WaitingTask(ParentTask.DeleteMessage)) { ledger.run(code, "deleteMessages", "messageIds" to messageIds) }
    }

    private companion object {
        /** The most that the server takes at once (functions-ledger/src/voiceMessages.ts). */
        const val MAX_IDS = 50
    }
}

/**
 * Prices live in two places: kids' devices show the lists in the household document, and the server
 * charges what its catalog says. Every change here goes to the catalog first, so a change that stops
 * halfway never shows a price or reward the server doesn't know. Trying again finishes it.
 */
internal class HouseholdRewards(
    private val documents: Documents,
    private val account: StateFlow<Account>,
    streams: HouseholdStreams,
    private val kids: Flow<List<Kid>>,
    private val ledger: Ledger,
    private val session: ParentSession,
    private val background: CoroutineContext,
    private val now: () -> Instant,
    scope: CoroutineScope,
    stopTimeoutMillis: Long = DEFAULT_STOP_TIMEOUT_MILLIS,
) : RewardsRepository {
    override val rewards = account.sharedLive(scope, stopTimeoutMillis) { home ->
        streams.household(home)
            .mapNotNull { seen -> seen.value?.let { Seen(rewardsIn(it[REWARDS]), seen.fromCache) } }.known()
    }

    override val shopItems = account.sharedLive(scope, stopTimeoutMillis) { home ->
        val path = "households/${home.householdCode}"
        val gearAndThemes = streams.household(home)
            .map { Seen(it.value?.get(GEAR) to it.value?.get(THEMES), it.fromCache) }
            .distinctUntilChanged()
        combine(documents.watchAll("$path/catalog"), gearAndThemes) { catalog, household ->
            onShopItemsParsed?.invoke()
            val items = shopItemsIn(catalog.value, household.value.first, household.value.second)
            Seen(items, catalog.fromCache || household.fromCache)
        }.known().flowOn(background) // The web's built-in list is large to read.
    }

    override val rewardsAreLive = account.sharedLive(scope, stopTimeoutMillis) { home ->
        streams.household(home).map { !it.fromCache }
    }

    /** For callers without a client ID: IDs of rewards whose adding stopped halfway, so trying again doesn't make a second one. */
    private val unfinished = ConcurrentHashMap<NewReward, String>()

    override suspend fun addReward(reward: NewReward) {
        val home = "households/${account.ready().householdCode}"
        // The server keeps one catalog entry per item ID and tells the kids only about the first.
        val id = reward.clientId?.let { "reward_" + LedgerIds.sanitizeIdSegment(it) }
            ?: unfinished.getOrPut(reward) { "reward_${now().toEpochMilli()}" }
        val saved = reward.copy(title = reward.title.trim(), costPoints = reward.costPoints.coerceAtLeast(1), heroIds = chosenKids(reward.heroIds))
        saveInCatalog(
            WaitingTask(ParentTask.AddReward, saved.title), "reward", id,
            "title" to saved.title, "costPoints" to saved.costPoints, "active" to true,
            "announce" to true, "heroIds" to saved.heroIds.sorted().ifEmpty { null },
        )
        heroErrors { documents.edit(home, REWARDS) { withReward(it, id, saved) } }
        unfinished.remove(reward)
    }

    override suspend fun setRewardCost(rewardId: String, costPoints: Long) {
        val home = "households/${account.ready().householdCode}"
        val cost = costPoints.coerceAtLeast(1)
        val reward = savedReward(home, rewardId) ?: throw HeroException(Reason.NoLongerThere)
        // With its title, in case the server doesn't have this reward yet.
        saveInCatalog(WaitingTask(ParentTask.ChangeReward, reward.title), "reward", rewardId, "title" to reward.title, "costPoints" to cost, "active" to true)
        heroErrors { documents.edit(home, REWARDS) { withRewardCost(it, rewardId, cost) } }
    }

    override suspend fun setRewardHeroes(rewardId: String, heroIds: Set<String>) {
        val home = "households/${account.ready().householdCode}"
        val reward = savedReward(home, rewardId) ?: throw HeroException(Reason.NoLongerThere)
        val chosen = chosenKids(heroIds)
        saveInCatalog(
            WaitingTask(ParentTask.ChangeReward, reward.title), "reward", rewardId,
            "title" to reward.title, "costPoints" to reward.costPoints.coerceAtLeast(1), "active" to true,
            "heroIds" to chosen.sorted(),
        )
        var found = false
        heroErrors {
            documents.edit(home, REWARDS) { saved ->
                withRewardHeroes(saved, rewardId, chosen).also { list -> found = list.any { it.hasId(rewardId) } }
            }
        }
        if (!found) throw HeroException(Reason.NoLongerThere)
    }

    /** As the web does: only kids who are still here, and all of them is the same as no choice. */
    private suspend fun chosenKids(heroIds: Set<String>): Set<String> {
        if (heroIds.isEmpty()) return heroIds
        val currentKids = withTimeoutOrNull(10_000) { kids.first() }?.map { it.id }
            ?: throw HeroException(Reason.Offline)
        val chosen = heroIds intersect currentKids.toSet()
        return if (chosen.size == currentKids.size) emptySet() else chosen
    }

    // Like the web app, this leaves waiting requests alone: their points stay set aside on the
    // server, and approving or rejecting them works without the reward.
    override suspend fun removeReward(rewardId: String) {
        val home = "households/${account.ready().householdCode}"
        val reward = savedReward(home, rewardId)
        saveInCatalog(
            WaitingTask(ParentTask.RemoveReward, reward?.title), "reward", rewardId,
            "costPoints" to reward?.costPoints?.coerceAtLeast(0), "active" to false,
        )
        heroErrors { documents.edit(home, REWARDS) { withoutReward(it, rewardId) } }
    }

    private suspend fun savedReward(home: String, id: String): FamilyReward? {
        val household = heroErrors { documents.get(home, REWARDS) } ?: throw HeroException(Reason.NoLongerThere)
        return rewardsIn(household[REWARDS]).find { it.id == id }
    }

    override suspend fun setShopItemCost(item: ShopItem, costCoins: Long) {
        val home = "households/${account.ready().householdCode}"
        val kind = item.kind.ledgerKind
        val cost = costCoins.coerceAtLeast(1)
        val saved = heroErrors { documents.get("$home/catalog/${LedgerIds.catalogDocId(kind, item.id)}") }
            ?: throw HeroException(Reason.NoLongerThere)
        saveInCatalog(
            WaitingTask(ParentTask.ChangeShopItem, item.title), kind, item.id,
            "costCoins" to cost,
            // The server saves 0 for every price it isn't given.
            "costSparks" to saved.number("costSparks"), "costPoints" to saved.number("costPoints"),
            "active" to true,
        )
        val shownIn = when (item.kind) {
            ShopItemKind.Gear -> GEAR
            ShopItemKind.Theme -> THEMES
            ShopItemKind.Pet -> return
        }
        heroErrors { documents.edit(home, shownIn) { withShopItem(it, item, mapOf("costCoins" to cost)) ?: it } }
    }

    override suspend fun setGearBonus(item: ShopItem, bonus: GearBonus) {
        if (item.kind != ShopItemKind.Gear || bonus.percent !in 0..200) throw HeroException(Reason.Refused)
        val home = "households/${account.ready().householdCode}"
        var found = false
        session.withParent(WaitingTask(ParentTask.ChangeGearBonus, item.title)) {
            heroErrors {
                documents.edit(home, GEAR) { saved ->
                    val changed = withShopItem(saved, item, bonus.toFields())
                    found = changed != null
                    changed ?: saved
                }
            }
        }
        if (!found) throw HeroException(Reason.NoLongerThere)
    }

    private suspend fun saveInCatalog(task: WaitingTask, kind: String, itemId: String, vararg fields: Pair<String, Any?>) {
        val code = account.ready().householdCode
        session.withParent(task) { ledger.run(code, "upsertCatalog", "kind" to kind, "itemId" to itemId, *fields) }
    }
}

internal class HouseholdSecurity(
    documents: Documents,
    private val account: StateFlow<Account>,
    private val ledger: Ledger,
    private val session: ParentSession,
    scope: CoroutineScope,
    stopTimeoutMillis: Long = DEFAULT_STOP_TIMEOUT_MILLIS,
) : SecurityRepository {
    override val devices = account.sharedLive(scope, stopTimeoutMillis) { home ->
        documents.watchAll("households/${home.householdCode}/members").list { docs ->
            docs.map { it.toDevice(home.uid) }
                .sortedWith(compareByDescending<FamilyDevice> { it.isThisDevice }.thenByDescending { it.lastSeenAt ?: Instant.MIN })
        }
    }

    override val bedtime = account.sharedLive(scope, stopTimeoutMillis) { home ->
        documents.watch("households/${home.householdCode}/ledger_config/household", "bedtime")
            .filterNot { it.value == null && it.fromCache }.map { it.value.toBedtime() }
    }

    private suspend fun parentAction(task: WaitingTask, action: String, vararg args: Pair<String, Any?>): Fields {
        val code = account.ready().householdCode
        return session.withParent(task) { ledger.run(code, action, *args) }
    }

    override suspend fun setBedtime(bedtime: Bedtime) {
        // LocalTime prints "21:00", or more when it has seconds.
        parentAction(
            WaitingTask(ParentTask.SetBedtime), "setBedtime",
            "enabled" to bedtime.enabled,
            "start" to bedtime.start.toString().take(5),
            "end" to bedtime.end.toString().take(5),
        )
    }

    override suspend fun setPin(newPin: String) {
        val code = account.ready().householdCode
        // The first PIN can't be behind the PIN. Setting one also starts a parent session.
        val result = if (session.isPinSet()) {
            parentAction(WaitingTask(ParentTask.ChangePin), "setParentPin", "newPin" to newPin)
        } else {
            ledger.run(code, "setParentPin", "newPin" to newPin)
        }
        session.opened(result)
    }

    override suspend fun createPairingCode(): PairingCode {
        val code = account.ready().householdCode
        val invite = parentAction(WaitingTask(ParentTask.Pair), "createInviteToken")
        return PairingCode(
            householdCode = code,
            token = invite.text("inviteToken") ?: throw HeroException(Reason.Unknown),
            expiresAt = invite.time("expiresAtMs") ?: invite.time("expiresAt") ?: throw HeroException(Reason.Unknown),
        )
    }

    override suspend fun signOutDevice(device: FamilyDevice) {
        parentAction(WaitingTask(ParentTask.LogOutDevice, device.label), "revokeDevice", "targetUid" to device.uid, "deviceId" to device.deviceId.ifEmpty { null })
    }

    override suspend fun passkeys(): List<Passkey> =
        (ledger.run(account.ready().householdCode, "listPasskeys", "rpId" to PASSKEY_SITE)["passkeys"] as? List<*>)
            .orEmpty().mapNotNull { it.asFields()?.toPasskey() }

    override suspend fun passkeyCreationJson(): String =
        session.withParent(WaitingTask(ParentTask.AddPasskey)) { session.passkeyOptions("passkeyRegisterBegin") }

    override suspend fun addPasskey(responseJson: String, label: String) {
        session.withParent(WaitingTask(ParentTask.AddPasskey)) { session.passkeyResponse("passkeyRegisterFinish", responseJson, "label" to label.trim()) }
    }

    override suspend fun removePasskey(id: String) {
        parentAction(WaitingTask(ParentTask.RemovePasskey), "removePasskey", "credentialId" to id)
    }
}
