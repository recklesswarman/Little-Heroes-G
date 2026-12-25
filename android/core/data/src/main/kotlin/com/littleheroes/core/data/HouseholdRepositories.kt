package com.littleheroes.core.data

import com.littleheroes.core.contract.LedgerIds
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.filterNot
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.CoroutineContext

/** Follows the household this device is in. Emits nothing while there is none. */
@OptIn(ExperimentalCoroutinesApi::class)
private fun <T> StateFlow<Account>.live(watch: (Account.Ready) -> Flow<T>): Flow<T> =
    map { it as? Account.Ready }
        .distinctUntilChanged { old, new -> old?.uid == new?.uid && old?.householdCode == new?.householdCode }
        .flatMapLatest { if (it == null) emptyFlow() else watch(it) }
        .distinctUntilChanged()

/**
 * Reads a list, but keeps back an empty one that only the cache knows of. That one means "not
 * loaded yet", and a screen would say there is nothing to do.
 */
private fun <T> Flow<Seen<List<Doc>>>.list(read: (List<Doc>) -> List<T>): Flow<List<T>> =
    map { Seen(read(it.value), it.fromCache) }.known()

private fun <T> Flow<Seen<List<T>>>.known(): Flow<List<T>> =
    filterNot { it.value.isEmpty() && it.fromCache }.map { it.value }

internal class HouseholdFamily(documents: Documents, account: StateFlow<Account>) : FamilyRepository {
    // The web app keeps the order of the documents too.
    override val kids = account.live { home ->
        documents.watchAll("households/${home.householdCode}/heroes").list { docs -> docs.map { it.toKid() } }
    }

    override val wallets = account.live { home ->
        documents.watchAll("households/${home.householdCode}/wallets").list { docs ->
            docs.filter { it.fields["archived"] != true }.map { it.toWallet() }
        }.map { wallets -> wallets.associateBy { it.heroId } }
    }
}

internal class HouseholdInbox(
    documents: Documents,
    private val account: StateFlow<Account>,
    private val ledger: Ledger,
    private val session: ParentSession,
    private val now: () -> Instant,
) : InboxRepository {
    override val requests = account.live { home ->
        documents.watchAll("households/${home.householdCode}/approval_requests", "status" to "pending")
            .list { docs -> docs.mapNotNull { it.toRequest() }.sortedBy { it.createdAt } }
    }

    override val messages = account.live { home ->
        documents.watchAll("households/${home.householdCode}/kid_messages")
            .list { docs -> docs.mapNotNull { it.toMessage(now()) }.sortedByDescending { it.sentAt } }
    }

    override suspend fun approve(request: ApprovalRequest) = when (request.kind) {
        RequestKind.Chore -> answer(request, "approveTaskPoints", "approved")
        RequestKind.Reward -> answer(request, "approveReward", "captured", "approved")
    }

    override suspend fun reject(request: ApprovalRequest) = when (request.kind) {
        RequestKind.Chore -> answer(request, "rejectTask", "rejected")
        RequestKind.Reward -> answer(request, "rejectReward", "voided", "rejected")
    }

    private suspend fun answer(request: ApprovalRequest, action: String, vararg sameAnswer: String) {
        val code = account.ready().householdCode
        try {
            session.withParent { ledger.run(code, action, "requestId" to request.id) }
        } catch (e: HeroException) {
            // Someone else gave the same answer a moment earlier, which is what was asked for.
            if (e.earlierAnswer !in sameAnswer) throw e
        }
    }

    override suspend fun sendMessage(heroId: String?, text: String, clientId: String): Instant? {
        val code = account.ready().householdCode
        return session.withParent {
            ledger.run(code, "sendKidMessage", "clientUuid" to clientId, "text" to text.trim(), "heroId" to heroId)
        }.time("alertWaitsUntil")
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
    private val ledger: Ledger,
    private val session: ParentSession,
    private val background: CoroutineContext,
    private val now: () -> Instant,
) : RewardsRepository {
    override val rewards = account.live { home ->
        documents.watch("households/${home.householdCode}", REWARDS)
            .mapNotNull { seen -> seen.value?.let { Seen(rewardsIn(it[REWARDS]), seen.fromCache) } }.known()
    }

    override val shopItems = account.live { home ->
        val path = "households/${home.householdCode}"
        combine(documents.watchAll("$path/catalog"), documents.watch(path, GEAR, THEMES)) { catalog, household ->
            val items = shopItemsIn(catalog.value, household.value?.get(GEAR), household.value?.get(THEMES))
            Seen(items, catalog.fromCache || household.fromCache)
        }.known().flowOn(background) // The web's built-in list is large to read.
    }

    override val rewardsAreLive = account.live { home ->
        documents.watch("households/${home.householdCode}", REWARDS).map { !it.fromCache }
    }

    /** For callers without a client ID: IDs of rewards whose adding stopped halfway, so trying again doesn't make a second one. */
    private val unfinished = ConcurrentHashMap<NewReward, String>()

    override suspend fun addReward(reward: NewReward) {
        val home = "households/${account.ready().householdCode}"
        // The server keeps one catalog entry per item ID and tells the kids only about the first.
        val id = reward.clientId?.let { "reward_" + LedgerIds.sanitizeIdSegment(it) }
            ?: unfinished.getOrPut(reward) { "reward_${now().toEpochMilli()}" }
        val saved = reward.copy(title = reward.title.trim(), costPoints = reward.costPoints.coerceAtLeast(1), heroIds = chosenKids(home, reward.heroIds))
        saveInCatalog(
            "reward", id,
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
        saveInCatalog("reward", rewardId, "title" to reward.title, "costPoints" to cost, "active" to true)
        heroErrors { documents.edit(home, REWARDS) { withRewardCost(it, rewardId, cost) } }
    }

    override suspend fun setRewardHeroes(rewardId: String, heroIds: Set<String>) {
        val home = "households/${account.ready().householdCode}"
        val chosen = chosenKids(home, heroIds)
        var found = false
        session.withParent {
            heroErrors {
                documents.edit(home, REWARDS) { saved ->
                    withRewardHeroes(saved, rewardId, chosen).also { list -> found = list.any { it.hasId(rewardId) } }
                }
            }
        }
        if (!found) throw HeroException(Reason.NoLongerThere)
    }

    /** As the web does: only kids who are still here, and all of them is the same as no choice. */
    private suspend fun chosenKids(home: String, heroIds: Set<String>): Set<String> {
        if (heroIds.isEmpty()) return heroIds
        val kids = withTimeoutOrNull(10_000) { documents.watchAll("$home/heroes").list { docs -> docs.map { it.id } }.first() }
            ?: throw HeroException(Reason.Offline)
        val chosen = heroIds intersect kids.toSet()
        return if (chosen.size == kids.size) emptySet() else chosen
    }

    // Like the web app, this leaves waiting requests alone: their points stay set aside on the
    // server, and approving or rejecting them works without the reward.
    override suspend fun removeReward(rewardId: String) {
        val home = "households/${account.ready().householdCode}"
        val cost = savedReward(home, rewardId)?.costPoints?.coerceAtLeast(0)
        saveInCatalog("reward", rewardId, "costPoints" to cost, "active" to false)
        heroErrors { documents.edit(home, REWARDS) { withoutReward(it, rewardId) } }
    }

    private suspend fun savedReward(home: String, id: String): FamilyReward? {
        val household = heroErrors { documents.get(home) } ?: throw HeroException(Reason.NoLongerThere)
        return rewardsIn(household[REWARDS]).find { it.id == id }
    }

    override suspend fun setShopItemCost(item: ShopItem, costCoins: Long) {
        val home = "households/${account.ready().householdCode}"
        val kind = item.kind.ledgerKind
        val cost = costCoins.coerceAtLeast(1)
        val saved = heroErrors { documents.get("$home/catalog/${LedgerIds.catalogDocId(kind, item.id)}") }
            ?: throw HeroException(Reason.NoLongerThere)
        saveInCatalog(
            kind, item.id,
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
        session.withParent {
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

    private suspend fun saveInCatalog(kind: String, itemId: String, vararg fields: Pair<String, Any?>) {
        val code = account.ready().householdCode
        session.withParent { ledger.run(code, "upsertCatalog", "kind" to kind, "itemId" to itemId, *fields) }
    }

    private companion object {
        const val REWARDS = "realLifeRewards"

        /** Only the gear a parent changed. See [withShopItem]. */
        const val GEAR = "digitalGear"
        const val THEMES = "profileThemes"
    }
}

internal class HouseholdSecurity(
    documents: Documents,
    private val account: StateFlow<Account>,
    private val ledger: Ledger,
    private val session: ParentSession,
) : SecurityRepository {
    override val devices = account.live { home ->
        documents.watchAll("households/${home.householdCode}/members").list { docs ->
            docs.map { it.toDevice(home.uid) }
                .sortedWith(compareByDescending<FamilyDevice> { it.isThisDevice }.thenByDescending { it.lastSeenAt ?: Instant.MIN })
        }
    }

    override val bedtime = account.live { home ->
        documents.watch("households/${home.householdCode}/ledger_config/household", "bedtime")
            .filterNot { it.value == null && it.fromCache }.map { it.value.toBedtime() }
    }

    private suspend fun parentAction(action: String, vararg args: Pair<String, Any?>): Fields {
        val code = account.ready().householdCode
        return session.withParent { ledger.run(code, action, *args) }
    }

    override suspend fun setBedtime(bedtime: Bedtime) {
        // LocalTime prints "21:00", or more when it has seconds.
        parentAction(
            "setBedtime",
            "enabled" to bedtime.enabled,
            "start" to bedtime.start.toString().take(5),
            "end" to bedtime.end.toString().take(5),
        )
    }

    override suspend fun setPin(newPin: String) {
        val code = account.ready().householdCode
        // The first PIN can't be behind the PIN. Setting one also starts a parent session.
        val result = if (session.isPinSet()) {
            parentAction("setParentPin", "newPin" to newPin)
        } else {
            ledger.run(code, "setParentPin", "newPin" to newPin)
        }
        session.opened(result)
    }

    override suspend fun createPairingCode(): PairingCode {
        val code = account.ready().householdCode
        val invite = parentAction("createInviteToken")
        return PairingCode(
            householdCode = code,
            token = invite.text("inviteToken") ?: throw HeroException(Reason.Unknown),
            expiresAt = invite.time("expiresAtMs") ?: invite.time("expiresAt") ?: throw HeroException(Reason.Unknown),
        )
    }

    override suspend fun signOutDevice(device: FamilyDevice) {
        parentAction("revokeDevice", "targetUid" to device.uid, "deviceId" to device.deviceId.ifEmpty { null })
    }

    override suspend fun passkeys(): List<Passkey> =
        (ledger.run(account.ready().householdCode, "listPasskeys", "rpId" to PASSKEY_SITE)["passkeys"] as? List<*>)
            .orEmpty().mapNotNull { it.asFields()?.toPasskey() }

    override suspend fun passkeyCreationJson(): String =
        session.withParent { session.passkeyOptions("passkeyRegisterBegin") }

    override suspend fun addPasskey(responseJson: String, label: String) {
        session.withParent { session.passkeyResponse("passkeyRegisterFinish", responseJson, "label" to label.trim()) }
    }

    override suspend fun removePasskey(id: String) {
        parentAction("removePasskey", "credentialId" to id)
    }
}
