package com.littleheroes.core.data

import com.littleheroes.core.contract.KidWords
import com.littleheroes.core.contract.StoryRules
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Instant

/** What parents make for the kids. Port of the Studio's part of src/state/store.js and ledgerStoreBridge.js. */
internal class HouseholdStudio(
    private val documents: Documents,
    private val account: StateFlow<Account>,
    private val ledger: Ledger,
    private val session: ParentSession,
    private val kids: Flow<List<Kid>>,
    private val now: () -> Instant,
    scope: CoroutineScope,
    stopTimeoutMillis: Long,
) : StudioRepository {
    override val things = account.sharedLive(scope, stopTimeoutMillis) { home ->
        documents.watch("households/${home.householdCode}", *LISTS, DELETED).mapNotNull { seen -> seen.value?.let(::thingsIn) }
    }

    override val blockedTopics = account.sharedLive(scope, stopTimeoutMillis) { home ->
        documents.watch("households/${home.householdCode}", "parentSettings").mapNotNull { seen -> seen.value?.let(::topicsIn) }
    }

    override suspend fun give(thing: NewThing) {
        val code = account.ready().householdCode
        val home = "households/$code"
        val soldAs = thing.kind.soldAs
        if (thing.kind !in CAN_MAKE || soldAs == null || thing.way == StudioWay.Goal || (thing.way == StudioWay.Shop && thing.coins < 1)) throw HeroException(Reason.Refused)
        val household = heroErrors { documents.get(home) } ?: throw HeroException(Reason.NoLongerThere)
        if (!thing.isKind(topicsIn(household))) throw HeroException(Reason.Refused)
        val kids = thing.heroId?.let(::listOf) ?: currentKids()
        if (kids.isEmpty()) throw HeroException(Reason.NoLongerThere)
        val saved = thing.toSaved(now())

        // The server first, as in HouseholdRewards. A gift is the kids' from now on, and its box only unwraps it.
        session.withParent(WaitingTask(ParentTask.GiveThing, thing.name)) {
            val entry = arrayOf("itemId" to thing.id, "title" to thing.name, "heroIds" to listOfNotNull(thing.heroId), "active" to true)
            if (thing.way == StudioWay.Shop) {
                ledger.run(code, "upsertCatalog", *entry, "kind" to soldAs, "costCoins" to thing.coins)
            } else {
                val kind = if (thing.kind == StudioKind.Furniture) soldAs else "studio_item"
                if (thing.kind != StudioKind.Furniture) ledger.run(code, "upsertCatalog", *entry, "kind" to kind, "costCoins" to 0)
                kids.forEach { kid ->
                    ledger.run(code, "grantItem", "heroId" to kid, "kind" to kind, "itemId" to thing.id, "reason" to "parent_gift", "uniqueSuffix" to "gift_${kid}_${thing.id}")
                }
            }
        }
        heroErrors {
            if (thing.way == StudioWay.Gift) documents.edit(home, CRATES) { it.withFirst(crate(thing, saved)) }
            documents.edit(home, "stateSnapshot.${thing.kind.list}") { it.withFirst(saved) }
            if (thing.kind != StudioKind.Furniture) documents.edit(home, GEAR) { it.withFirst(saved) }
        }
    }

    private suspend fun currentKids(): List<String> =
        withTimeoutOrNull(10_000) { kids.first() }?.map { it.id } ?: throw HeroException(Reason.Offline)

    private fun crate(thing: NewThing, saved: Fields): Fields = mapOf(
        "id" to "crate_${thing.id}", "item" to saved, "targetChildProfile" to (thing.heroId ?: "all"), "isOpened" to false, "unboxed" to false,
        "category" to when (thing.kind) { StudioKind.Weapon -> "weapon"; StudioKind.Furniture -> "furniture"; else -> "gear" },
        "openedByHeroIds" to emptyList<String>(), "createdAt" to now().toString(),
    )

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
        val CAN_MAKE = setOf(StudioKind.Weapon, StudioKind.PetGear, StudioKind.Furniture)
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

        /** As householdAvoidTopics in src/services/companionSafety.js: the story topics and the ones for Rex. */
        fun topicsIn(household: Fields): List<String> {
            val settings = household["parentSettings"].asFields().orEmpty()
            val lists = listOf(settings["storyControls"].asFields()?.get("avoidTopics"), settings["restrictedTopics"])
            return lists.flatMap { (it as? List<*>).orEmpty() }.mapNotNull { (it as? String)?.let(StoryRules::cleanTopic) }.distinct().take(StoryRules.MAX_TOPICS)
        }

        fun NewThing.isKind(topics: List<String>) = KidWords.problem(name, topics) == null &&
            (story.isBlank() || KidWords.problem(story, topics) == null) && (voice.isBlank() || KidWords.problem(voice, topics, isSpoken = true) == null)

        /** The same fields as publishStudioItem in src/views/ParentStudioView.js. */
        fun NewThing.toSaved(now: Instant): Fields = mapOf(
            "id" to id, "name" to KidWords.tidy(name), "title" to KidWords.tidy(name), "desc" to KidWords.tidy(story), "craftedBy" to KidWords.tidy(madeBy).ifEmpty { "Mom & Dad" },
            "deliveryMethod" to way.key, "targetChildProfile" to (heroId ?: "all"), "costCoins" to coins, "isParentCrafted" to true, "isCustomAI" to true, "unlocked" to false,
            "createdAt" to now.toString(),
        ) + (if (picture.isEmpty()) emptyMap() else mapOf("image" to picture)) + when (kind) {
            StudioKind.Weapon -> mapOf(
                "category" to "Weapons", "archetype" to shape.ifEmpty { "laser_sword" }, "statBonusType" to help.key, "statBonusPercent" to percent.toLong(),
                "statBonusLabel" to "+$percent% Boss Attack Power", "voiceLine" to KidWords.tidy(voice), "icon" to "swords",
            )
            StudioKind.Furniture -> mapOf(
                "slot" to hqPlace.key, "furnitureType" to hqPlace.key, "themeId" to "custom", "comfortBuffPercent" to percent.toLong(),
                "comfortBuffLabel" to "+$percent% HQ Room Comfort & Focus", "petVoiceLine" to KidWords.tidy(voice), "icon" to hqPlace.icon, "isCustom" to true,
            )
            else -> mapOf(
                "category" to "Pet Gear", "socket" to place.key, "targetPetSocket" to place.key, "meshArchetype" to shape, "defaultColor" to color, "primaryColor" to color,
                "secondaryColor" to "#fbbf24", "aura" to glow, "statBonusType" to help.key, "statBonusPercent" to percent.toLong(), "statBonusLabel" to "+$percent% ${help.label}",
                "petVoiceLine" to KidWords.tidy(voice), "icon" to place.icon,
            )
        }

        /** In place of the one with its ID, or before the others. */
        fun Any?.withFirst(item: Fields): List<Any?> {
            val list = (this as? List<*>).orEmpty()
            val at = list.indexOfFirst { it.asFields()?.text("id") == item["id"] }
            return if (at < 0) listOf(item) + list else list.toMutableList().also { it[at] = item }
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
