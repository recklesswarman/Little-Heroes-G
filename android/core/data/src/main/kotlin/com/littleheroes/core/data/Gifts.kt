package com.littleheroes.core.data

import com.littleheroes.core.contract.KidWords
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.filterNot
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import java.time.Instant

/** Something a parent made that waits in a box. */
data class Gift(
    val id: String,
    val itemId: String,
    val kind: StudioKind,
    val name: String,
    val story: String,
    val picture: String,
    /** What the pet says about it. */
    val voice: String,
    val madeBy: String,
    /** For days in a row. The server gives it when its box is opened. */
    val isForGoal: Boolean = false,
)

interface GiftRepository {
    /** The boxes a kid hasn't opened yet, oldest first, and then those of reached goals. */
    fun gifts(heroId: String): Flow<List<Gift>>

    /** A kid's goals for days in a row: a reached one first, then the one with the fewest days left. */
    fun goals(heroId: String): Flow<List<KidGoal>>

    /** Unwraps it and puts it on, as on the web. The kid has had it since the parent gave it, unless it is for a goal. */
    suspend fun open(heroId: String, gift: Gift)
}

internal const val CRATES = "pendingGiftCrates"

/** What still waits in a box for this kid, so no page shows it before. */
internal fun wrappedFor(kid: String, crates: Any?): Set<String> =
    listOfFields(crates).filter { it.waitsFor(kid) }.mapNotNullTo(mutableSetOf()) { it["item"].asFields()?.text("id") }

/** What a kid has, without what still waits in a box. */
internal fun List<Doc>.unwrapped(kid: String, crates: Any?): List<Doc> {
    val wrapped = wrappedFor(kid, crates)
    return if (wrapped.isEmpty()) this else filter { it.fields.text("itemId") !in wrapped }
}

/** As getGiftCratesForHero in src/state/store.js. */
internal fun Fields.waitsFor(kid: String): Boolean = isFor(kid) && !isOpenedBy(kid)

private fun Fields.isFor(kid: String) = (text("targetChildProfile") ?: "all") in setOf("all", kid)
private fun Fields.isOpenedBy(kid: String): Boolean = (this["openedByHeroIds"] as? List<*>)?.contains(kid) ?: (this["unboxed"] == true)

internal fun listOfFields(saved: Any?): List<Fields> = (saved as? List<*>).orEmpty().mapNotNull { it.asFields() }

internal class HouseholdGifts(
    private val documents: Documents,
    private val account: StateFlow<Account>,
    private val ledger: Ledger,
    private val now: () -> Instant,
) : GiftRepository {
    override fun gifts(heroId: String): Flow<List<Gift>> = combine(boxes(heroId), goals(heroId)) { boxes, goals -> boxes + goals.mapNotNull { it.gift } }.distinctUntilChanged()

    @OptIn(ExperimentalCoroutinesApi::class)
    private fun <T> atHome(watch: (home: String) -> Flow<T>): Flow<T> = account.map { (it as? Account.Ready)?.householdCode }.distinctUntilChanged()
        .flatMapLatest { code -> if (code == null) emptyFlow() else watch("households/$code") }.distinctUntilChanged()

    private fun boxes(heroId: String): Flow<List<Gift>> = atHome { home ->
        combine(documents.watchHousehold(home, CRATES, "parentSettings"), documents.watchAll("$home/inventory", "ownerId" to heroId)) { household, owned ->
            // A box from before the parent's side gave the things itself holds nothing the kid has. Only the server can give it.
            val mine = owned.value.filter { (it.fields.number("qty") ?: 0) > 0 }.mapTo(mutableSetOf()) { it.fields.text("itemId") }
            listOfFields(household.value?.get(CRATES)).filter { it.waitsFor(heroId) }.mapNotNull { it.toGift(topicsIn(household.value.orEmpty())) }.filter { it.itemId in mine }.reversed()
        }
    }

    override fun goals(heroId: String): Flow<List<KidGoal>> = atHome { home ->
        val clock = documents.watch("$home/ledger_config/household", "bedtime", "timeZone").filterNot { it.value == null && it.fromCache }.map { it.value.toHouseholdClock() }
        combine(
            documents.watch("$home/ledger_config/habit_goals"), documents.watchHousehold(home, *LISTS, "parentSettings"), familyDay(clock, now),
        ) { goals, household, today -> goalsOf(heroId, goals.value.orEmpty(), thingsIn(household.value.orEmpty()), topicsIn(household.value.orEmpty()), today) }
    }

    private fun thingsIn(household: Fields): Map<String, Pair<StudioKind, Fields>> =
        KINDS.flatMap { kind -> listOfFields(household[kind.list]).filter(kind::holds).map { it.text("id").orEmpty() to (kind to it) } }.toMap()

    private fun Fields.toGift(blockedTopics: List<String>): Gift? {
        val item = this["item"].asFields() ?: return null
        val kind = when (text("category")) {
            "weapon" -> StudioKind.Weapon
            "furniture" -> StudioKind.Furniture
            "toy" -> StudioKind.Toy
            "food" -> StudioKind.Snack
            else -> StudioKind.entries.find { it.category != null && it.category == item.text("category") }
                ?: if (item.text("category") == "Weapons") StudioKind.Weapon else StudioKind.PetGear
        }
        return item.toGift(text("id") ?: return null, kind, blockedTopics)
    }

    private suspend fun openGoal(home: String, heroId: String, gift: Gift) {
        // Read first, so a kid without a connection gets the whole gift or nothing.
        val item = heroErrors { thingsIn(documents.watchHousehold(home, *LISTS).first().value.orEmpty()) }[gift.itemId]?.second.orEmpty()
        ledger.run(account.ready().householdCode, "claimHabitGoal", "heroId" to heroId, "itemId" to gift.itemId)
        putOn("$home/heroes/$heroId", gift, item)
    }

    override suspend fun open(heroId: String, gift: Gift) {
        val home = "households/${account.ready().householdCode}"
        if (gift.isForGoal) return openGoal(home, heroId, gift)
        var item: Fields? = null
        heroErrors {
            val kids = documents.watchAll("$home/heroes").first().value.map { it.id }
            documents.edit(home, "$SNAPSHOT.$CRATES") { saved ->
                (saved as? List<*>)?.map { one ->
                    val crate = one.asFields()?.takeIf { it.text("id") == gift.id } ?: return@map one
                    item = crate["item"].asFields()
                    if (!crate.waitsFor(heroId)) return@map one
                    val opened = (crate["openedByHeroIds"] as? List<*>).orEmpty() + heroId
                    val isForAll = (crate.text("targetChildProfile") ?: "all") == "all"
                    crate + mapOf(
                        "openedByHeroIds" to opened, "grantedHeroIds" to ((crate["grantedHeroIds"] as? List<*>).orEmpty() + heroId).distinct(),
                        "isOpened" to true, "unboxed" to (!isForAll || opened.containsAll(kids)),
                    )
                } ?: saved
            }
        }
        putOn("$home/heroes/$heroId", gift, item ?: return)
    }

    private suspend fun putOn(profile: String, gift: Gift, item: Fields) = heroErrors {
        when (gift.kind) {
            StudioKind.Weapon -> documents.merge(profile, mapOf("equippedWeapon" to gift.itemId))
            StudioKind.HeroGear -> documents.merge(profile, mapOf("equippedPetGear" to gift.name))
            StudioKind.PetGear -> {
                val slot = petSlot(item.text("socket") ?: item.text("targetPetSocket"))
                val petId = documents.watch(profile, "activePetId").first().value?.text("activePetId") ?: FIRST_PET
                documents.merge(profile, mapOf("equippedPetGearMap" to mapOf(petId to mapOf(slot to gift.itemId, webSocket.getValue(slot) to gift.itemId))))
            }
            else -> Unit
        }
    }

    private companion object {
        val KINDS = StudioKind.entries - StudioKind.Villain
        val LISTS = KINDS.map { it.list }.distinct().toTypedArray()
    }
}

/** What a kid sees of a thing in a box. */
internal fun Fields.toGift(id: String, kind: StudioKind, blockedTopics: List<String>, isForGoal: Boolean = false): Gift? = Gift(
    id = id, itemId = text("id") ?: return null, kind = kind,
    name = text("name") ?: text("title") ?: return null, story = text("desc").orEmpty(), picture = itemPicture(),
    voice = (text("petVoiceLine") ?: text("voiceLine")).orEmpty().takeIf { KidWords.problem(it, blockedTopics) == null }.orEmpty(), madeBy = text("craftedBy").orEmpty(),
    isForGoal = isForGoal,
)
