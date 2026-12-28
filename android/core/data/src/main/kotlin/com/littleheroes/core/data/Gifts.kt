package com.littleheroes.core.data

import com.littleheroes.core.contract.KidWords
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map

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
)

interface GiftRepository {
    /** The boxes a kid hasn't opened yet, oldest first. */
    fun gifts(heroId: String): Flow<List<Gift>>

    /** Unwraps it and puts it on, as on the web. The kid has had it since the parent gave it. */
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

internal class HouseholdGifts(private val documents: Documents, private val account: StateFlow<Account>) : GiftRepository {
    @OptIn(ExperimentalCoroutinesApi::class)
    override fun gifts(heroId: String): Flow<List<Gift>> = account.map { (it as? Account.Ready)?.householdCode }.distinctUntilChanged().flatMapLatest { code ->
        if (code == null) return@flatMapLatest emptyFlow()
        val home = "households/$code"
        combine(documents.watchHousehold(home, CRATES, "parentSettings"), documents.watchAll("$home/inventory", "ownerId" to heroId)) { household, owned ->
            // A box from before the parent's side gave the things itself holds nothing the kid has. Only the server can give it.
            val mine = owned.value.filter { (it.fields.number("qty") ?: 0) > 0 }.mapTo(mutableSetOf()) { it.fields.text("itemId") }
            listOfFields(household.value?.get(CRATES)).filter { it.waitsFor(heroId) }.mapNotNull { it.toGift(topicsIn(household.value.orEmpty())) }.filter { it.itemId in mine }.reversed()
        }
    }.distinctUntilChanged()

    private fun Fields.toGift(blockedTopics: List<String>): Gift? {
        val item = this["item"].asFields() ?: return null
        return Gift(
            id = text("id") ?: return null, itemId = item.text("id") ?: return null,
            kind = when (text("category")) {
                "weapon" -> StudioKind.Weapon
                "furniture" -> StudioKind.Furniture
                "toy" -> StudioKind.Toy
                "food" -> StudioKind.Snack
                else -> if (item.text("category") == "Weapons") StudioKind.Weapon else StudioKind.PetGear
            },
            name = item.text("name") ?: item.text("title") ?: return null, story = item.text("desc").orEmpty(), picture = item.itemPicture(),
            voice = (item.text("petVoiceLine") ?: item.text("voiceLine")).orEmpty().takeIf { KidWords.problem(it, blockedTopics) == null }.orEmpty(), madeBy = item.text("craftedBy").orEmpty(),
        )
    }

    override suspend fun open(heroId: String, gift: Gift) {
        val home = "households/${account.ready().householdCode}"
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
            StudioKind.PetGear -> {
                val slot = petSlot(item.text("socket") ?: item.text("targetPetSocket"))
                val petId = documents.watch(profile, "activePetId").first().value?.text("activePetId") ?: FIRST_PET
                documents.merge(profile, mapOf("equippedPetGearMap" to mapOf(petId to mapOf(slot to gift.itemId, webSocket.getValue(slot) to gift.itemId))))
            }
            else -> Unit
        }
    }
}
