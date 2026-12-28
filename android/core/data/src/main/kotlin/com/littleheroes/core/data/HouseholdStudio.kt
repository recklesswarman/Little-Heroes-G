package com.littleheroes.core.data

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.withTimeoutOrNull

/** What parents make for the kids. Port of the Studio's part of src/state/store.js and ledgerStoreBridge.js. */
internal class HouseholdStudio(
    private val documents: Documents,
    private val account: StateFlow<Account>,
    private val ledger: Ledger,
    private val session: ParentSession,
    scope: CoroutineScope,
    stopTimeoutMillis: Long,
) : StudioRepository {
    override val things = account.sharedLive(scope, stopTimeoutMillis) { home ->
        documents.watch("households/${home.householdCode}", *LISTS, DELETED).mapNotNull { seen -> seen.value?.let(::thingsIn) }
    }

    override suspend fun takeBack(thing: StudioThing) {
        val code = account.ready().householdCode
        val home = "households/$code"
        val owners = owners(home, thing.id)
        val wrapped = heroErrors { documents.get(home) }?.get("stateSnapshot").asFields()?.get("pendingGiftCrates").items()
            .filter { it.isAbout(thing.id) }
        val waiting = owners.filter { kid -> wrapped.any { it.waitsFor(kid) } }
        // The server first, so nothing is still for sale that the parent no longer sees. Trying again finishes it.
        session.withParent(WaitingTask(ParentTask.TakeBack, thing.name)) {
            if (thing.kind.soldAs != null) ledger.run(code, "upsertCatalog", "kind" to thing.kind.soldAs, "itemId" to thing.id, "active" to false)
            waiting.forEach { ledger.run(code, "revokeItem", "heroId" to it, "itemId" to thing.id, "clientUuid" to "delete_${thing.id}") }
        }
        val isKept = (owners - waiting.toSet()).isNotEmpty()
        heroErrors {
            for (list in listOf(CRATES, BOUNTIES)) documents.edit(home, list) { saved -> saved.without { it.isAbout(thing.id) } }
            for (list in listOf("stateSnapshot.${thing.kind.list}", GEAR)) documents.edit(home, list) { saved ->
                if (isKept) saved.changed(thing.id) { it + ("deliveryMethod" to TAKEN_BACK) } else saved.without { it.text("id") == thing.id }
            }
            if (!isKept) documents.edit(home, DELETED) { saved -> ((saved as? List<*>).orEmpty() + thing.id).distinct() }
        }
    }

    /** The kids who have it, as the server knows. */
    private suspend fun owners(home: String, itemId: String): List<String> {
        val items = withTimeoutOrNull(10_000) { heroErrors { documents.watchAll("$home/inventory", where = "itemId" to itemId).first { !it.fromCache } } }
            ?: throw HeroException(Reason.Offline)
        return items.value.filter { (it.fields.number("qty") ?: 0) > 0 }.mapNotNull { it.fields.text("ownerId") }
    }

    private companion object {
        const val GEAR = "digitalGear"
        const val DELETED = "deletedCustomItemIds"
        const val CRATES = "stateSnapshot.pendingGiftCrates"
        const val BOUNTIES = "stateSnapshot.pendingBounties"
        const val TAKEN_BACK = "taken_back"
        val LISTS = StudioKind.entries.map { "stateSnapshot.${it.list}" }.toTypedArray()

        fun thingsIn(household: Fields): List<StudioThing> {
            val deleted = (household[DELETED] as? List<*>).orEmpty().toSet()
            return StudioKind.entries.flatMap { kind -> household["stateSnapshot.${kind.list}"].items().map { kind to it } }
                .filter { (_, saved) -> saved.text("id") !in deleted && saved.text("deliveryMethod") != TAKEN_BACK }
                .sortedByDescending { (_, saved) -> saved.time("createdAt") }
                .mapNotNull { (kind, saved) -> thing(kind, saved) }
        }

        fun thing(kind: StudioKind, saved: Fields): StudioThing? {
            val isVillain = kind == StudioKind.Villain
            return StudioThing(
                id = saved.text("id") ?: return null, kind = kind, name = saved.text("name") ?: saved.text("title") ?: return null, picture = saved.itemPicture(),
                way = if (isVillain) null else StudioWay.entries.find { it.key == saved.text("deliveryMethod") } ?: StudioWay.Gift,
                coins = saved.number(if (isVillain) "rewardCoins" else "costCoins") ?: 0,
                heroId = saved.text("targetChildProfile").takeIf { it != "all" },
            )
        }

        fun Any?.items(): List<Fields> = (this as? List<*>).orEmpty().mapNotNull { it.asFields() }
        fun Any?.without(isGone: (Fields) -> Boolean): Any? = (this as? List<*>)?.filterNot { it.asFields()?.let(isGone) == true }
        fun Any?.changed(id: String, change: (Fields) -> Fields): Any? =
            (this as? List<*>)?.map { item -> item.asFields()?.takeIf { it.text("id") == id }?.let(change) ?: item }

        fun Fields.isAbout(itemId: String) = this["item"].asFields()?.text("id") == itemId

        /** As getGiftCratesForHero in src/state/store.js. */
        fun Fields.waitsFor(kid: String): Boolean {
            val opened = this["openedByHeroIds"] as? List<*>
            return (text("targetChildProfile") ?: "all") in setOf("all", kid) && if (opened != null) kid !in opened else this["unboxed"] != true
        }
    }
}
