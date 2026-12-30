package com.littleheroes.core.data

import com.littleheroes.core.contract.WebData
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapNotNull
import java.time.Instant
import java.time.ZoneId
import kotlin.coroutines.CoroutineContext

private val builtInLooks: List<Fields> by lazy {
    (fromJson(WebData.load("profile_themes")) as List<*>).mapNotNull { it.asFields() }
}
internal val builtInPets: Map<String, Fields> by lazy {
    (fromJson(WebData.load("pets")) as List<*>).mapNotNull { it.asFields() }.associateBy { it.text("id").orEmpty() }
}

/** Servings one buy of a shop snack gives. The server uses the same list. */
private val snackServings: Fields by lazy { fromJson(WebData.load("snack_servings")).asFields().orEmpty() }

/** Port of servingsPerBuy in shared/ledger/currencies.js. */
private fun servings(id: String): Long = snackServings.number(id) ?: if (id.startsWith("toy3d_snack_")) 3 else 0

/** Every kid starts with this look (src/state/heroDefaults.js). */
private const val FIRST_LOOK = "theme_dragon_emerald"
internal const val FIRST_PET = "1"

/** The household's fields the shop reads. */
private val HOUSEHOLD_FIELDS = arrayOf("realLifeRewards", "digitalGear", "profileThemes", "worldAdventureMap", CRATES, "parentCustomToys", *HOMEMADE_PETS)

/**
 * Prices come from the server's catalog, which is what it charges and what the parent panel sets.
 * An item without a price there can't be bought, so it isn't shown.
 */
internal class HouseholdKidShop(
    private val documents: Documents,
    private val account: StateFlow<Account>,
    private val ledger: Ledger,
    private val background: CoroutineContext,
    private val now: () -> Instant,
    private val zone: () -> ZoneId = ZoneId::systemDefault,
) : KidShopRepository {
    @OptIn(ExperimentalCoroutinesApi::class)
    override fun shop(heroId: String): Flow<KidShop> = account.map { (it as? Account.Ready)?.householdCode }.distinctUntilChanged().flatMapLatest { code ->
        if (code == null) emptyFlow() else shopOf("households/$code", heroId)
    }

    private fun shopOf(path: String, heroId: String): Flow<KidShop> {
        val family = combine(
            documents.watchHousehold(path, *HOUSEHOLD_FIELDS),
            documents.watchAll("$path/catalog"),
            documents.watchAll("$path/approval_requests", "status" to "pending"),
        ) { household, catalog, requests ->
            // An empty catalog that only the cache knows of isn't loaded yet.
            if (household.value == null || (catalog.value.isEmpty() && catalog.fromCache)) null
            else Triple(household.value, catalog.value, requests.value)
        }
        val mine = combine(
            documents.watch("$path/heroes/$heroId"),
            documents.watch("$path/wallets/$heroId"),
            documents.watchAll("$path/inventory", "ownerId" to heroId),
        ) { profile, wallet, owned ->
            if (profile.value == null || wallet.value == null) null else Triple(profile.value, wallet.value, owned.value)
        }
        return combine(family.mapNotNull { it }, mine.mapNotNull { it }) { (household, catalog, requests), (profile, wallet, owned) ->
            shopFor(Doc(heroId, profile), Doc(heroId, wallet), household, catalog, owned.unwrapped(heroId, household[CRATES]), requests)
        }.distinctUntilChanged().flowOn(background) // The web's built-in list is large to read.
    }

    private fun shopFor(
        hero: Doc, wallet: Doc, household: Fields, catalog: List<Doc>, owned: List<Doc>, requests: List<Doc>,
    ): KidShop {
        val money = wallet.toWallet()
        val petId = hero.fields.text("activePetId") ?: FIRST_PET
        val stuff = Stuff(hero.id, hero.fields, petId, owned.associateBy({ it.fields.text("itemId").orEmpty() }, { it.fields }))
        return KidShop(
            kid = hero.toKid(),
            points = (money.goldPoints - money.heldGoldPoints).coerceAtLeast(0),
            coins = money.coins,
            sparks = wallet.fields["pets"].asFields()?.get(petId).asFields()?.number("PET_SPARKS") ?: 0,
            petName = petName(petId, homemadePetsIn(household)),
            treats = treatsIn(household["realLifeRewards"], catalog, requests, hero.id),
            items = itemsIn(household, catalog, stuff, seasonOf(hero.fields, household["worldAdventureMap"].asFields(), now().atZone(zone()).toLocalDate()).key),
        )
    }

    override suspend fun ask(heroId: String, treat: Treat, tryId: String) {
        ledger.run(
            account.ready().householdCode, "requestReward",
            "heroId" to heroId, "rewardId" to treat.id, "requestId" to "hold_reward_$tryId", "title" to treat.title,
        )
    }

    override suspend fun buy(heroId: String, item: KidItem, tryId: String) {
        val home = account.ready()
        try {
            ledger.run(
                home.householdCode, "purchase",
                "heroId" to heroId, "kind" to item.ledgerKind, "itemId" to item.id,
                "petId" to activePet(home, heroId), "clientUuid" to tryId,
            )
        } catch (e: HeroException) {
            // Bought on another tablet a moment ago: the kid has it, and nothing was paid twice.
            if (item.perBuy > 0 || !e.isAlreadyOwned) throw e
        }
    }

    override suspend fun use(heroId: String, item: KidItem, tryId: String) {
        val home = account.ready()
        val profile = "households/${home.householdCode}/heroes/$heroId"
        when (item.use) {
            ItemUse.Battle -> save(profile, "equippedWeapon" to item.id)
            ItemUse.Shield -> save(profile, "equippedGear" to mapOf("shield" to item.id))
            ItemUse.Music -> save(profile, "equippedGear" to mapOf("music" to item.id))
            ItemUse.HeroWears -> save(profile, "equippedPetGear" to item.title)
            ItemUse.Look -> save(profile, "equippedProfileTheme" to item.id)
            ItemUse.PetWears -> {
                val slot = item.petSlot ?: return
                val worn = mapOf(slot to item.id, webSocket.getValue(slot) to item.id)
                save(profile, "equippedPetGearMap" to mapOf(activePet(home, heroId) to worn))
            }
            ItemUse.Feed -> {
                val petId = activePet(home, heroId)
                ledger.run(
                    home.householdCode, "consume",
                    "heroId" to heroId, "itemId" to item.id, "quantity" to 1L, "petId" to petId, "clientUuid" to tryId,
                )
                var fed: PetNeeds? = null
                heroErrors {
                    documents.edit(profile, "petSanctuary") { saved ->
                        val needs = needsAt(saved, petId, now()) + (item.snackGives ?: anySnack)
                        fed = needs
                        withNeeds(saved, petId, needs, now())
                    }
                }
                fed?.let { save(profile, "petStatsMap" to mapOf(petId to it.toFields())) }
            }
            ItemUse.Toy, ItemUse.Collect -> Unit
        }
    }

    /** Changes these fields of the kid's profile and nothing else, also inside a map. */
    private suspend fun save(profile: String, change: Pair<String, Any?>) = heroErrors { documents.merge(profile, mapOf(change)) }

    private suspend fun activePet(home: Account.Ready, heroId: String): String = heroErrors {
        documents.watch("households/${home.householdCode}/heroes/$heroId", "activePetId").first()
    }.value?.text("activePetId") ?: FIRST_PET
}

/** From shared/ledger/core.js. */
internal val HeroException.isAlreadyOwned: Boolean
    get() = reason == Reason.Refused && serverMessage?.contains("already owns one-time item") == true

/** The web keeps a pet's gear under two names each. */
internal val webSocket = mapOf("masks" to "head", "capes" to "back", "armor" to "chest", "boots" to "feet")

/** Port of normalizeGearSlot in src/data/petGearStudioData.js. */
internal fun petSlot(socket: String?): String = when (socket?.lowercase()) {
    "back", "capes", "cape" -> "capes"
    "chest", "armor" -> "armor"
    "feet", "boots", "boot" -> "boots"
    else -> "masks"
}

/** "Rex the T-Rex" is called Rex, as on the web (getCompanionCopy). */
internal fun petName(petId: String, customPets: Any?): String {
    val pet = byId(customPets)[petId] ?: builtInPets[petId] ?: builtInPets.getValue(FIRST_PET)
    return shortName(pet)
}

internal fun shortName(pet: Fields): String {
    val name = pet.text("shortName") ?: pet.text("name") ?: return "Rex"
    return Regex("""^(.+?)\s+the\s+""", RegexOption.IGNORE_CASE).find(name)?.groupValues?.get(1) ?: name
}

private fun treatsIn(saved: Any?, catalog: List<Doc>, requests: List<Doc>, heroId: String): List<Treat> {
    val prices = catalog.filter { it.fields.text("kind") == "reward" }.associate { it.fields.text("itemId") to it.fields }
    val waiting = requests.filter { it.fields.text("kind") == "reward" && it.fields.text("heroId") == heroId }
        .mapTo(mutableSetOf()) { it.fields.text("rewardId") }
    val pictures = (saved as? List<*>).orEmpty().mapNotNull { it.asFields() }.associate { it.text("id") to it.picture("image") }
    return rewardsIn(saved)
        .filter { it.heroIds.isEmpty() || heroId in it.heroIds }
        .filter { prices[it.id]?.get("active") != false }
        .map { reward ->
            Treat(
                id = reward.id,
                title = reward.title,
                description = reward.description,
                costPoints = prices[reward.id]?.number("costPoints")?.takeIf { it > 0 } ?: reward.costPoints,
                icon = reward.icon,
                picture = pictures[reward.id],
                isWaiting = reward.id in waiting,
            )
        }
}

/** What the kid has and wears. */
internal class Stuff(val heroId: String, val profile: Fields, petId: String, val owned: Map<String, Fields>) {
    val gear = profile["equippedGear"].asFields().orEmpty()
    val petWears = profile["equippedPetGearMap"].asFields()?.get(petId).asFields().orEmpty()
    val look = profile.text("equippedProfileTheme") ?: FIRST_LOOK

    fun has(id: String) = (owned[id]?.number("qty") ?: 0) > 0

    /** The server counts servings, or the pieces themselves when an item has no servings. */
    fun left(id: String): Int = owned[id]?.let { it.number("servingsRemaining") ?: it.number("qty") }?.coerceIn(0, 999)?.toInt() ?: 0
}

internal fun itemsIn(household: Fields, catalog: List<Doc>, stuff: Stuff, season: String): List<KidItem> {
    // The web keeps toys that parents made in a list of their own.
    val changedGear = byId(household["parentCustomToys"]) + byId(household["digitalGear"])
    val changedLooks = byId(household["profileThemes"])
    val looks = builtInLooks.associateBy { it.text("id").orEmpty() }
    // An item can have two entries, from when it was a gift that a parent took back. The one that is on counts.
    val items = catalog.sortedBy { it.fields["active"] == false }.mapNotNull { entry ->
        val price = entry.fields
        val id = price.text("itemId") ?: return@mapNotNull null
        // Taken back or no longer sold. A kid who has it keeps it.
        if (price["active"] == false && !stuff.has(id)) return@mapNotNull null
        when (val kind = price.text("kind")) {
            "digital_gear", "studio_item" -> {
                val known = builtInGear[id].orEmpty() + changedGear[id].orEmpty()
                if (known.isEmpty()) null else gearItem(id, kind, known, price, stuff)
            }
            "theme" -> {
                val known = looks[id].orEmpty() + changedLooks[id].orEmpty()
                val itsSeason = known.text("seasonId")
                if (known.isEmpty() || (itsSeason != null && itsSeason != season && !stuff.has(id))) null
                else lookItem(id, known, price, stuff)
            }
            else -> null
        }
    }.filter { it.isOwned || it.costCoins > 0 || it.costSparks > 0 }.distinctBy { it.id }
    return mixed(items)
}

private fun gearItem(id: String, kind: String, known: Fields, price: Fields, stuff: Stuff): KidItem? {
    val use = useOf(known)
    val isOwned = known["isStarter"] == true || stuff.has(id)
    // Made for one kid, or given in another way than the shop. What a kid has stays, so it can be used.
    val delivery = known.text("deliveryMethod")
    val madeFor = known.text("targetChildProfile")
    if (!isOwned && (delivery ?: "hero_shop") != "hero_shop") return null
    if (!isOwned && (madeFor ?: "all") !in setOf("all", stuff.heroId)) return null

    val title = known.text("title") ?: known.text("name") ?: price.text("title") ?: id
    val slot = if (use == ItemUse.PetWears) petSlot(known.text("targetPetSocket") ?: known.text("equipSlot") ?: known.text("subcategory")) else null
    // Without servings, the server sells it once.
    val perBuy = if (use == ItemUse.Feed) (price.number("servingsPerPurchase") ?: servings(id)).coerceIn(0, 999).toInt() else 0
    val left = if (use == ItemUse.Feed) stuff.left(id) else 0
    val isEatenUp = use == ItemUse.Feed && perBuy == 0 && isOwned && left == 0
    if (isEatenUp) return null
    return KidItem(
        id = id,
        group = groupOf(known),
        use = use,
        title = title,
        description = known.text("desc").orEmpty(),
        picture = (known + ("id" to id)).itemPicture(),
        costCoins = price.number("costCoins") ?: 0,
        costSparks = price.number("costSparks") ?: 0,
        bonus = known.text("statBonusLabel").orEmpty(),
        xpPercent = if (use == ItemUse.HeroWears) xpOf(known) else 0,
        madeBy = if (known["isParentCrafted"] == true || known["isCustomAI"] == true) known.text("craftedBy") else null,
        isOwned = if (use == ItemUse.Feed) left > 0 else isOwned,
        isInUse = when (use) {
            ItemUse.Battle -> stuff.profile.text("equippedWeapon") in setOf(id, title)
            ItemUse.Shield -> isOwned
            ItemUse.Music -> stuff.gear.text("music") == id
            ItemUse.PetWears -> stuff.petWears.text(slot!!) == id
            ItemUse.HeroWears -> stuff.profile.text("equippedPetGear") in setOf(id, title)
            else -> false
        },
        left = left,
        perBuy = perBuy,
        ledgerKind = kind,
        petSlot = slot,
        snackGives = if (use == ItemUse.Feed) snackGives(known) else null,
    )
}

private val anySnack = PetNeeds(tummy = 35, clean = 0, happy = 20, energy = 15)

/** The same for every snack, and the bonus on its card on top. Port of snackGives in src/state/workflows/shopWorkflow.js. */
private fun snackGives(snack: Fields): PetNeeds {
    val bonus = (snack.number("statBonusPercent") ?: 0).coerceIn(0, 100).toInt()
    return when (snack.text("statBonusType")) {
        "hunger_boost" -> anySnack.plus(tummy = bonus)
        "hygiene_boost" -> anySnack.plus(clean = bonus)
        "joy_boost" -> anySnack.plus(happy = bonus)
        "energy_boost" -> anySnack.plus(energy = bonus)
        else -> anySnack
    }
}

private fun lookItem(id: String, known: Fields, price: Fields, stuff: Stuff) = KidItem(
    id = id,
    group = ItemGroup.Looks,
    use = ItemUse.Look,
    title = known.text("name") ?: price.text("title") ?: id,
    description = known.text("desc").orEmpty(),
    picture = null,
    costCoins = price.number("costCoins") ?: 0,
    color = known.text("primaryColor")?.takeIf { Regex("^#[0-9a-fA-F]{6}$").matches(it) },
    isOwned = id == FIRST_LOOK || stuff.has(id),
    isInUse = stuff.look == id,
    // It only comes around once a year.
    isNew = known.text("seasonId") != null && !stuff.has(id),
    ledgerKind = "theme",
)

private fun Fields.kinds() = setOfNotNull(text("category")?.lowercase(), (text("subCategory") ?: text("subcategory"))?.lowercase())

private fun Set<String>.hasAny(vararg names: String) = names.any { it in this }

/** The order of these checks is the web's (src/state/workflows/shopWorkflow.js). */
internal fun useOf(item: Fields): ItemUse {
    val kinds = item.kinds()
    return when {
        kinds.hasAny("snacks", "food") || item.text("usageType") != null -> ItemUse.Feed
        kinds.hasAny("weapons", "weapon") -> ItemUse.Battle
        "shield_upgrade" in kinds || item.text("statBonusType") == "shield_duration" -> ItemUse.Shield
        kinds.hasAny("music", "music_track") -> ItemUse.Music
        kinds.hasAny("toy", "toys", "pet toys") || item.text("toyType") != null -> ItemUse.Toy
        kinds.hasAny("badges", "badge", "trophies", "trophy", "stickers", "sticker", "loot") -> ItemUse.Collect
        kinds.hasAny("pet gear", "pet_gear") -> ItemUse.PetWears
        else -> ItemUse.HeroWears
    }
}

private fun groupOf(item: Fields): ItemGroup = when (useOf(item)) {
    ItemUse.Battle, ItemUse.Music -> ItemGroup.Battle
    ItemUse.Feed -> ItemGroup.Snacks
    ItemUse.Collect -> ItemGroup.Collectibles
    else -> ItemGroup.HeroAndPet
}

/** Cheapest first within a group, and one of each group in turn, so "All" starts with a bit of everything. */
private fun mixed(items: List<KidItem>): List<KidItem> {
    val groups = ItemGroup.entries.map { group ->
        items.filter { it.group == group }.sortedWith(compareBy({ it.costCoins }, { it.title }))
    }
    return (0 until (groups.maxOfOrNull { it.size } ?: 0)).flatMap { row -> groups.mapNotNull { it.getOrNull(row) } }
}
