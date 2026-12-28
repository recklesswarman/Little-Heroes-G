package com.littleheroes.core.data

import com.littleheroes.core.contract.LedgerIds
import com.littleheroes.core.contract.LevelCurves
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
import java.time.DateTimeException
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlin.coroutines.CoroutineContext
import kotlin.math.roundToInt
import kotlin.random.Random

private fun webList(name: String): List<Fields> = (fromJson(WebData.load(name)) as List<*>).mapNotNull { it.asFields() }

private val builtInTreats by lazy { webList("pet_treats") }
private val builtInToys by lazy { webList("pet_toys") }
private val builtInMoves by lazy { webList("pet_moves") }
private val moveLengths by lazy {
    fromJson(WebData.load("move_lengths")).asFields().orEmpty().values.mapNotNull { it.asFields() }.map {
        MoveLength((it.number("duration") ?: 0).toInt(), it.number("coins") ?: 0, it.number("sparks") ?: 0, it.number("xp") ?: 0)
    }
}
private val builtInLands by lazy { webList("trip_lands") }
private val treasures by lazy { webList("trip_treasures").associateBy { it.text("biomeId") } }
private val postcards by lazy { webList("trip_postcards").associateBy { it.text("biomeId") } }
private val tripLengths by lazy {
    webList("trip_lengths").map {
        val chance = it.decimal("gearChance") ?: 0.0
        // Less often than a treasure, as on the web.
        TripLength((it.number("minutes") ?: 15).toInt(), it.decimal("rewardMultiplier") ?: 1.0, percent(chance), percent(chance * 0.7))
    }
}
private val starterPets: Set<Any?> by lazy { (fromJson(WebData.load("starter_pets")) as List<*>).toSet() }
internal val petClothes: List<Pair<GearPart, Fields>> by lazy {
    val byPart = fromJson(WebData.load("pet_gear")).asFields().orEmpty()
    GearPart.entries.flatMap { part -> (byPart[part.slot] as? List<*>).orEmpty().mapNotNull { it.asFields() }.map { part to it } }
}

private fun percent(chance: Double) = (chance * 100).roundToInt()

private fun Fields.decimal(key: String): Double? = (this[key] as? Number)?.toDouble()

private val HOUSEHOLD_FIELDS = arrayOf("digitalGear", "parentCustomFood", "parentCustomToys", CRATES, *HOMEMADE_PETS)

private const val TRIP_SNACK = "expedition_snack"
private const val ROOM = "habitat_slot"
private const val POSTCARDS_KEPT = 50

/** Pets, their needs and their trips. Prices are the server's, and so is what a trip pays. */
internal class HouseholdKidPets(
    private val documents: Documents,
    private val account: StateFlow<Account>,
    private val ledger: Ledger,
    private val background: CoroutineContext,
    private val now: () -> Instant,
    private val zone: () -> ZoneId = ZoneId::systemDefault,
) : KidPetsRepository {
    override fun pets(heroId: String): Flow<KidPets> = atHome { petsOf(it, heroId) }

    @OptIn(ExperimentalCoroutinesApi::class)
    private fun <T> atHome(read: (path: String) -> Flow<T>): Flow<T> =
        account.map { (it as? Account.Ready)?.householdCode }.distinctUntilChanged().flatMapLatest { code ->
            if (code == null) emptyFlow() else read("households/$code")
        }

    private fun petsOf(path: String, heroId: String): Flow<KidPets> {
        val family = combine(
            documents.watchHousehold(path, *HOUSEHOLD_FIELDS),
            documents.watchAll("$path/catalog"),
            documents.watchAll("$path/reward_rules", "activityType" to "expedition"),
        ) { household, catalog, rules ->
            // An empty catalog that only the cache knows of isn't loaded yet.
            if (household.value == null || (catalog.value.isEmpty() && catalog.fromCache)) null
            else Triple(household.value, catalog.value, rules.value)
        }
        val mine = combine(
            documents.watch("$path/heroes/$heroId"),
            documents.watch("$path/wallets/$heroId"),
            documents.watchAll("$path/inventory", "ownerId" to heroId),
        ) { profile, wallet, owned ->
            if (profile.value == null || wallet.value == null) null else Triple(profile.value, wallet.value, owned.value)
        }
        return combine(family.mapNotNull { it }, mine.mapNotNull { it }) { (household, catalog, rules), (profile, wallet, owned) ->
            Page(heroId, household, catalog, rules, profile, wallet, owned.unwrapped(heroId, household[CRATES]), now()).pets()
        }.distinctUntilChanged().flowOn(background)
    }

    override fun moves(heroId: String): Flow<PetMoves> = atHome { path ->
        combine(
            documents.watch("$path/heroes/$heroId", "workoutStreakData").mapNotNull { it.value },
            documents.watch("$path/ledger_config/household").map { it.value?.text("timeZone") },
            ::Pair,
        ).distinctUntilChanged().let { saved -> movesOf(path, heroId, saved) }
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    private fun movesOf(path: String, heroId: String, saved: Flow<Pair<Fields, String?>>): Flow<PetMoves> =
        saved.flatMapLatest { (profile, timeZone) ->
            // The server pays each move once a day, by the family's clock.
            val day = now().atZone(familyZone(timeZone)).toLocalDate().toString()
            val paid = builtInMoves.map { move ->
                val txn = LedgerIds.activityTxnId(heroId, "dino_workout", move.text("id").orEmpty(), day)
                documents.watch("$path/ledger_transactions/$txn").map { it.value != null }
            }
            combine(paid) { done -> movesFor(profile["workoutStreakData"].asFields().orEmpty(), done) }
        }.distinctUntilChanged()

    private fun movesFor(streak: Fields, done: Array<Boolean>): PetMoves {
        val today = now().atZone(zone()).toLocalDate()
        val last = try {
            streak.text("lastDate")?.let(LocalDate::parse)
        } catch (_: DateTimeException) {
            null
        }
        val inARow = if (last == null || last < today.minusDays(1)) 0 else (streak.number("currentStreak") ?: 0).coerceIn(0, 9_999)
        val sunday = today.minusDays(today.dayOfWeek.value % 7L)
        // getDailyRotatingPetCoach in src/data/petsData.js.
        val coach = builtInPets.values.elementAt(today.dayOfYear % 8).text("id")
        return PetMoves(
            daysInARow = inARow.toInt(),
            days = (0L..6L).map(sunday::plusDays).filter { last != null && it <= last && it > last.minusDays(inARow) }.mapTo(mutableSetOf()) { it.dayOfWeek },
            today = today.dayOfWeek,
            moves = builtInMoves.mapIndexed { i, move ->
                val petId = move.text("coachId").orEmpty()
                PetMove(move.text("id").orEmpty(), petFrom(builtInPets.getValue(petId)), petId == coach, done[i])
            }.sortedBy { it.coach.id.toInt() },
            lengths = moveLengths,
        )
    }

    private fun familyZone(saved: String?): ZoneId = try {
        ZoneId.of(saved ?: "America/New_York") // The server's default.
    } catch (_: DateTimeException) {
        zone()
    }

    override suspend fun feed(heroId: String, petId: String, snack: PetSnack, tryId: String) {
        if (!snack.isFree) {
            run("consume", "heroId" to heroId, "itemId" to snack.id, "quantity" to 1L, "petId" to petId, "clientUuid" to tryId)
        }
        care(heroId, petId, friendship = 20) { it.plus(tummy = snack.tummy, happy = snack.happy, energy = snack.energy) }
    }

    override suspend fun scrub(heroId: String, petId: String) = care(heroId, petId) { it.plus(clean = 25) }

    override suspend fun play(heroId: String, petId: String, toy: PetToy) =
        care(heroId, petId) { it.plus(toy.tummy, toy.clean, toy.happy, toy.energy) }

    override suspend fun pat(heroId: String, petId: String, times: Int) = heroErrors {
        documents.edit(profile(heroId), "petSanctuary") { withFriendship(it, petId, 5L * times) }
    }

    private suspend fun care(heroId: String, petId: String, friendship: Long = 0, change: (PetNeeds) -> PetNeeds) {
        val path = profile(heroId)
        var needs: PetNeeds? = null
        heroErrors {
            documents.edit(path, "petSanctuary") { saved ->
                val after = change(needsAt(saved, petId, now()))
                needs = after
                val cared = withNeeds(saved, petId, after, now())
                if (friendship == 0L) cared else withFriendship(cared, petId, friendship)
            }
            // The web keeps a second copy for its older screens.
            needs?.let { documents.merge(path, mapOf("petStatsMap" to mapOf(petId to it.toFields()))) }
        }
    }

    override suspend fun buySnack(heroId: String, snack: PetSnack, tryId: String) = buy(heroId, "treat", snack.id, tryId)

    override suspend fun buyGear(heroId: String, petId: String, gear: PetGear, tryId: String) {
        try {
            buy(heroId, gear.ledgerKind, gear.id, tryId, "petId" to petId)
        } catch (e: HeroException) {
            // Bought on another tablet a moment ago: the kid has it, and nothing was paid twice.
            if (!e.isAlreadyOwned) throw e
        }
        wear(heroId, petId, gear.part, gear)
    }

    override suspend fun wear(heroId: String, petId: String, part: GearPart, gear: PetGear?) {
        val worn = mapOf(part.slot to gear?.id, webSocket.getValue(part.slot) to gear?.id)
        save(heroId, "equippedPetGearMap" to mapOf(petId to worn))
    }

    override suspend fun pick(heroId: String, petId: String) =
        save(heroId, "activePetId" to petId, "hasChosenStarterPet" to true)

    override suspend fun buyPet(heroId: String, petId: String, tryId: String) {
        try {
            buy(heroId, "pet", petId, tryId)
        } catch (e: HeroException) {
            if (!e.isAlreadyOwned) throw e
        }
        pick(heroId, petId)
    }

    override suspend fun pickFirst(heroId: String, petId: String) {
        run(
            "grantItem", "heroId" to heroId, "kind" to "pet", "itemId" to petId, "reason" to "starter_pet",
            "uniqueSuffix" to "starter_pet_${heroId}_starter_$petId",
        )
        pick(heroId, petId)
    }

    override suspend fun buyRoom(heroId: String, tryId: String) = buy(heroId, ROOM, ROOM, tryId)

    override suspend fun hatch(heroId: String, egg: MagicEgg) {
        try {
            run(
                "grantItem", "heroId" to heroId, "kind" to "pet", "itemId" to egg.petId, "reason" to "egg_hatch",
                "eggItemId" to egg.id, "uniqueSuffix" to "egg_hatch_${heroId}_${egg.id}",
            )
        } catch (e: HeroException) {
            // Older eggs gave the pet when the parent made them, and one may have hatched on another tablet.
            if (!e.isAlreadyOwned) throw e
        }
        pick(heroId, egg.petId)
        heroErrors {
            documents.edit(profile(heroId), "petSanctuary") { saved ->
                val sanctuary = saved.asFields() ?: return@edit saved
                sanctuary + ("unhatchedEggs" to (sanctuary["unhatchedEggs"] as? List<*>).orEmpty().filter { it.asFields()?.text("id") != egg.id })
            }
        }
    }

    override suspend fun send(heroId: String, pet: Pet, land: TripLand, length: TripLength, hasSnack: Boolean, tryId: String) {
        val path = profile(heroId)
        // The same after a retry, so the pet doesn't leave twice.
        val ending = tryId.filter { it.isLetterOrDigit() }.takeLast(8)
        val away = tripsIn(heroErrors { documents.watch(path, "activeExpeditions").first() }.value?.get("activeExpeditions"))
        if (away.any { it.text("id")?.endsWith("_$ending") == true }) return
        if (away.any { it.text("petId") == pet.id }) throw HeroException(Reason.Refused)
        if (hasSnack) buy(heroId, "fee", TRIP_SNACK, tryId, "petId" to pet.id)
        val start = now()
        val biome = builtInLands.first { it.text("id") == land.id }
        val trip = mapOf(
            "id" to "exp_${start.toEpochMilli()}_$ending",
            "petId" to (pet.id.toLongOrNull() ?: pet.id),
            "petName" to pet.name,
            "petAvatar" to pet.picture,
            "biomeId" to land.id,
            "biomeName" to land.name,
            "biomeEmoji" to biome.text("emoji"),
            "durationMinutes" to length.minutes.toLong(),
            "startTime" to start.toEpochMilli(),
            "endTime" to start.plusSeconds(length.minutes * 60L).toEpochMilli(),
            "snackPacked" to hasSnack,
            "affinityBonus" to (land.id in pet.lovedLands),
        )
        changeTrips(heroId) { trips -> if (trips.any { it.text("id")?.endsWith("_$ending") == true }) trips else trips + trip }
    }

    override suspend fun openPrizes(heroId: String, trip: PetTrip) {
        val path = profile(heroId)
        val saved = heroErrors { documents.watch(path, "activeExpeditions").first() }.value
        val record = tripsIn(saved?.get("activeExpeditions")).find { it.text("id") == trip.id } ?: return
        val activityId = "expedition_${trip.landId}"
        run(
            "recordActivity", "heroId" to heroId, "activityType" to "expedition", "activityId" to activityId,
            "cycleId" to trip.id, "taskId" to activityId, "petId" to trip.petId,
            // The server works out the extra from these, and pays no more than its own limit.
            "observedTokens" to trip.asked.coins, "observedXp" to trip.asked.xp,
        )
        if (trip.gear != null) {
            val drop = "${LedgerIds.activityTxnId(heroId, "expedition", activityId, trip.id)}_drop_${trip.gear}"
            try {
                run(
                    "grantItem", "heroId" to heroId, "kind" to "pet_gear", "itemId" to trip.gear,
                    "reason" to "expedition_drop", "uniqueSuffix" to drop,
                )
            } catch (e: HeroException) {
                if (!e.isAlreadyOwned) throw e
            }
        }
        heroErrors {
            val treasure = treasures[trip.landId].takeIf { trip.treasure != null }
            if (treasure != null) {
                documents.edit(path, "unlockedArtifacts") { before ->
                    val found = (before as? List<*>).orEmpty()
                    if (found.any { it.asFields()?.text("id") == treasure.text("id") }) before else found + treasure
                }
            }
            documents.edit(path, "expeditionHistory") { before ->
                val cards = (before as? List<*>).orEmpty()
                if (cards.any { it.asFields()?.text("id") == trip.id }) before
                else (listOf(postcard(record, trip, treasure)) + cards).take(POSTCARDS_KEPT)
            }
        }
        care(heroId, trip.petId) { it.plus(happy = 25, energy = 15) }
        // Last, so a try that stopped halfway can be made again.
        changeTrips(heroId) { trips -> trips.filter { it.text("id") != trip.id } }
    }

    /** What the web's pet journal shows. */
    private fun postcard(record: Fields, trip: PetTrip, treasure: Fields?): Fields {
        val land = builtInLands.first { it.text("id") == trip.landId }
        val card = postcards[trip.landId].orEmpty()
        val at = now()
        val local = at.atZone(zone())
        return record + mapOf(
            "claimedAt" to at.toEpochMilli(),
            "postcard" to mapOf(
                "id" to "post_${trip.id}",
                "title" to card.text("postcardTitle"),
                "story" to (card["stories"] as? List<*>)?.getOrNull(trip.story)?.toString()?.replace("{petName}", trip.petName),
                "biomeId" to trip.landId,
                "biomeName" to land.text("name"),
                "biomeEmoji" to land.text("emoji"),
                "petId" to trip.petId,
                "petName" to trip.petName,
                "timestamp" to at.toEpochMilli(),
                "dateString" to local.toLocalDate().toString(),
                "timeString" to "%02d:%02d".format(local.hour, local.minute),
            ),
            "rewards" to mapOf(
                "coinsAwarded" to trip.pay.coins,
                "xpAwarded" to trip.pay.xp,
                "sparksAwarded" to trip.pay.petXp / 2,
                "artifactDropped" to treasure,
                "gearDropped" to land["exclusiveGear"].takeIf { trip.gear != null },
            ),
        )
    }

    override suspend fun hurryTrips(heroId: String) = changeTrips(heroId) { trips ->
        val at = now().toEpochMilli()
        trips.map { it + ("endTime" to maxOf(at, (it.number("endTime") ?: at) - Duration.ofMinutes(15).toMillis())) }
    }

    /** The web also keeps the first trip in `petSanctuary.expedition`. */
    private suspend fun changeTrips(heroId: String, change: (List<Fields>) -> List<Fields>) {
        val path = profile(heroId)
        var trips = emptyList<Fields>()
        var isChanged = false
        heroErrors {
            documents.edit(path, "activeExpeditions") { before ->
                val was = tripsIn(before)
                trips = change(was)
                isChanged = trips != was
                if (isChanged) trips else before
            }
            if (!isChanged) return@heroErrors
            documents.edit(path, "petSanctuary") { saved ->
                val sanctuary = saved.asFields() ?: newSanctuary
                val shown = sanctuary["expedition"].asFields()?.text("petId")
                val trip = trips.find { it.text("petId") == shown } ?: trips.firstOrNull()
                sanctuary + ("expedition" to if (trip == null) mapOf("active" to false) else mapOf(
                    "active" to true,
                    "petId" to trip.text("petId"),
                    "startTime" to trip.number("startTime"),
                    "durationMs" to ((trip.number("endTime") ?: 0) - (trip.number("startTime") ?: 0)).coerceAtLeast(0),
                ))
            }
        }
    }

    private suspend fun buy(heroId: String, kind: String, itemId: String, tryId: String, vararg more: Pair<String, Any?>) =
        run("purchase", "heroId" to heroId, "kind" to kind, "itemId" to itemId, "clientUuid" to tryId, *more)

    private suspend fun run(action: String, vararg args: Pair<String, Any?>) {
        ledger.run(account.ready().householdCode, action, *args)
    }

    private fun profile(heroId: String) = "households/${account.ready().householdCode}/heroes/$heroId"

    private suspend fun save(heroId: String, vararg fields: Pair<String, Any?>) =
        heroErrors { documents.merge(profile(heroId), mapOf(*fields)) }
}

private fun tripsIn(saved: Any?): List<Fields> = (saved as? List<*>).orEmpty().mapNotNull { it.asFields() }

private val kinds = mapOf(
    "dino" to PetKind.Dino, "mystic" to PetKind.Magic, "beast" to PetKind.Animal, "aquatic" to PetKind.Water, "mech" to PetKind.Robot,
)

private fun petFrom(known: Fields, isMade: Boolean = false): Pet {
    val element = known.text("element").orEmpty().lowercase()
    return Pet(
        id = known.text("id").orEmpty(),
        name = shortName(known),
        species = if (isMade) "" else known.text("name").orEmpty().substringAfter(" the ", ""),
        kind = if (isMade) PetKind.FromParents else kinds[known.text("archetype")] ?: PetKind.Magic,
        picture = known.picture("avatar") ?: "$WEB_ORIGIN/assets/pets/rex.webp",
        description = if (isMade) known.text("backstory").orEmpty() else "",
        help = (known.number("baseBonusPercent") ?: 15).coerceIn(0, 200).toInt(),
        lovedLands = builtInLands.filter { land ->
            (land["preferredElements"] as? List<*>).orEmpty().any { it.toString().lowercase() in element }
        }.mapTo(mutableSetOf()) { it.text("id").orEmpty() },
    )
}

/** Everything the page is made from, read once. */
private class Page(
    private val heroId: String,
    private val household: Fields,
    catalog: List<Doc>,
    private val rules: List<Doc>,
    private val profile: Fields,
    private val wallet: Fields,
    owned: List<Doc>,
    private val now: Instant,
) {
    private val prices = catalog.map { it.fields }.filter { it["active"] != false }.associateBy { it.text("kind") to it.text("itemId") }
    private val allPrices = catalog
    private val mine = owned.map { it.fields }.filter { (it.number("qty") ?: 0) > 0 }
    private val petId = profile.text("activePetId") ?: FIRST_PET
    private val stuff = Stuff(heroId, profile, petId, owned.associateBy({ it.fields.text("itemId").orEmpty() }, { it.fields }))
    private val made = byId(homemadePetsIn(household))
    private val sanctuary = profile["petSanctuary"]

    private fun price(kind: String, id: String) = prices[kind to id]?.number("costCoins")?.takeIf { it > 0 }

    fun pets(): KidPets {
        val pets = pets(mine.filter { it.text("kind") == "pet" }.mapTo(mutableSetOf()) { it.text("itemId").orEmpty() })
        val buddy = pets.find { it.id == petId } ?: pets.first { it.id == FIRST_PET }
        val places = 1 + mine.filter { it.text("kind") == ROOM }.sumOf { it.number("qty") ?: 0 }
        val lands = lands()
        return KidPets(
            kid = Doc(heroId, profile).toKid(),
            coins = Doc(heroId, wallet).toWallet().coins,
            buddy = buddy,
            pets = pets.filter { it.isOwned || it.price != null },
            eggs = eggs(pets.filter { it.isOwned }.mapTo(mutableSetOf()) { it.id }),
            hasRoom = pets.count { it.isOwned } < places,
            roomPrice = price(ROOM, ROOM),
            snacks = snacks(),
            toys = toys(),
            gear = gear(),
            trips = tripsIn(profile["activeExpeditions"]).mapNotNull { trip(it, pets, lands) },
            tripPlaces = if ((wallet.number("heroLevel") ?: 1) >= 3) 2 else 1,
            lands = lands,
            tripLengths = tripLengths,
            tripSnackPrice = price("fee", TRIP_SNACK),
        )
    }

    private fun pets(ownedIds: Set<String>): List<Pet> {
        val isFirst = ownedIds.isEmpty()
        val known = builtInPets.values.map { petFrom(it) } + made.filterKeys { it in ownedIds }.values.map { petFrom(it, isMade = true) }
        val xp = wallet["pets"].asFields().orEmpty()
        return known.distinctBy { it.id }.map { pet ->
            val level = LevelCurves.petLevelFromCum((xp[pet.id].asFields()?.number("PET_XP") ?: 0).coerceAtLeast(0))
            val friends = friendship(sanctuary, pet.id)
            pet.copy(
                isOwned = pet.id in ownedIds,
                // The first one is free, from the ones the web starts with.
                price = if (isFirst) 0L.takeIf { pet.id in starterPets } else price("pet", pet.id),
                level = level.level,
                levelPart = if (level.level >= LevelCurves.PET_MAX_LEVEL) 1f else (level.xpIntoLevel.toFloat() / level.xpNext).coerceIn(0f, 1f),
                friendship = friends.level,
                friendshipPart = friends.part,
                needs = needsAt(sanctuary, pet.id, now),
                hasSparklyTeeth = friends.sparklesUntil > now.toEpochMilli(),
            )
        }.sortedBy { if (it.id == petId && it.isOwned) 0 else if (it.isOwned) 1 else 2 }
    }

    /** The server knows which eggs the kid has, and the profile or the family's list which pet is inside. */
    private fun eggs(ownedPets: Set<String>): List<MagicEgg> {
        val inside = (sanctuary.asFields()?.get("unhatchedEggs") as? List<*>).orEmpty().mapNotNull { it.asFields() }
            .associate { it.text("id") to it.text("petId") }
        return mine.filter { it.text("kind") == "egg" }.mapNotNull { egg ->
            val id = egg.text("itemId") ?: return@mapNotNull null
            val pet = inside[id] ?: listOf(id, id.removePrefix("egg_")).find { it in made } ?: return@mapNotNull null
            // It can't hatch a pet the kid already has.
            if (pet in ownedPets) return@mapNotNull null
            MagicEgg(id, pet)
        }
    }

    private fun isFor(item: Fields) = (item.text("targetChildProfile") ?: "all") in setOf("all", heroId)

    private fun snacks(): List<PetSnack> {
        val fromParents = (household["parentCustomFood"] as? List<*>).orEmpty().mapNotNull { it.asFields() }
        return (builtInTreats + fromParents).mapNotNull { snack ->
            val id = snack.text("id") ?: return@mapNotNull null
            val entry = prices["treat" to id]
            val left = stuff.left(id)
            val isFree = snack.number("costCoins") == 0L
            val isSold = isFor(snack) && (snack.text("deliveryMethod") ?: "hero_shop") == "hero_shop"
            val cost = entry?.number("costCoins") ?: 0
            if (!isFree && left == 0 && (cost <= 0 || !isSold)) return@mapNotNull null
            fun fill(key: String) = (snack.number(key) ?: 0).coerceIn(0, 100).toInt()
            PetSnack(
                id = id,
                name = snack.text("name") ?: id,
                description = snack.text("lore") ?: snack.text("desc").orEmpty(),
                picture = snack.itemPicture(),
                tummy = fill("hungerFill"), happy = fill("joyBoost"), energy = fill("energyFill"),
                costCoins = if (isFree) 0 else cost.coerceAtLeast(1),
                perBuy = if (!isSold || cost <= 0) 0 else (entry?.number("servingsPerPurchase") ?: 1).coerceIn(1, 999).toInt(),
                left = left,
            )
        }.distinctBy { it.id }
    }

    private fun toys(): List<PetToy> {
        val fromShop = (byId(household["digitalGear"]).let { changed -> builtInGear.mapValues { (id, item) -> item + changed[id].orEmpty() } + changed.filterKeys { it !in builtInGear } })
            .filter { (id, item) -> stuff.has(id) && useOf(item) == ItemUse.Toy }.values
        val fromParents = (household["parentCustomToys"] as? List<*>).orEmpty().mapNotNull { it.asFields() }
            .filter { stuff.has(it.text("id").orEmpty()) || (it.text("deliveryMethod") == null && isFor(it)) }
        return (builtInToys + fromParents + fromShop).mapNotNull { toy ->
            val amount = (toy.number("statRefillAmount") ?: 20).coerceIn(0, 100).toInt()
            val need = (toy.text("statRefillTarget") ?: toy.text("statRefillType") ?: "joy").lowercase()
            PetToy(
                id = toy.text("id") ?: return@mapNotNull null,
                name = toy.text("name") ?: toy.text("title") ?: return@mapNotNull null,
                description = toy.text("desc") ?: toy.text("description").orEmpty(),
                picture = toy.picture("thumbnail") ?: toy.itemPicture(),
                tummy = if (need == "hunger" || need == "all") amount else 0,
                clean = if (need == "hygiene" || need == "all") amount else 0,
                energy = if (need == "energy" || need == "all") amount else 0,
                happy = if (need !in setOf("hunger", "hygiene", "energy")) amount else 0,
            )
        }.distinctBy { it.id }
    }

    private fun gear(): List<PetGear> {
        val inShop = itemsIn(household, allPrices, stuff, season = "").filter { it.use == ItemUse.PetWears }.associateBy { it.id }
        val known = petClothes.mapNotNull { (part, item) ->
            val id = item.text("id").orEmpty()
            val sold = inShop[id]
            val cost = sold?.costCoins ?: price("pet_gear", id) ?: 0
            val isWorn = stuff.petWears.text(part.slot) == id
            if (cost <= 0 && !stuff.has(id) && !isWorn) return@mapNotNull null
            PetGear(
                id, part, item.text("name") ?: id, item.text("desc").orEmpty(), sold?.picture ?: item.itemPicture(),
                item.text("statBonusType").orEmpty(), (item.number("statBonusPercent") ?: 0).coerceIn(0, 200).toInt(),
                (item.number("level") ?: 1).coerceIn(1, 5).toInt(), cost, stuff.has(id), isWorn, sold?.ledgerKind ?: "pet_gear",
            )
        }
        val changed = byId(household["digitalGear"])
        val onlyInShop = inShop.values.filter { item -> known.none { it.id == item.id } }.map { item ->
            val fields = builtInGear[item.id].orEmpty() + changed[item.id].orEmpty()
            PetGear(
                item.id, GearPart.entries.first { it.slot == item.petSlot }, item.title, item.description, item.picture.orEmpty(),
                fields.text("statBonusType").orEmpty(), (fields.number("statBonusPercent") ?: 0).coerceIn(0, 200).toInt(),
                (fields.number("level") ?: 1).coerceIn(1, 5).toInt(), item.costCoins, item.isOwned, item.isInUse, item.ledgerKind,
            )
        }
        return known + onlyInShop
    }

    /** A land's own rule, or the one for all trips. A land the server doesn't pay for isn't offered. */
    private fun lands(): List<TripLand> = builtInLands.mapNotNull { land ->
        val id = land.text("id") ?: return@mapNotNull null
        val rule = rules.find { it.fields.text("activityId") == "expedition_$id" } ?: rules.find { it.fields.text("activityId") == null }
        val pays = rule?.fields?.takeIf { it["active"] != false } ?: return@mapNotNull null
        fun amount(key: String) = (pays.number(key) ?: 0).coerceAtLeast(0)
        TripLand(
            id, land.text("name") ?: id, amount("tokens"), amount("xp"), amount("petXp") + 2 * amount("sparks"),
            (pays.number("maxBuffPercent") ?: 50).coerceAtLeast(0),
        )
    }

    private fun trip(saved: Fields, pets: List<Pet>, lands: List<TripLand>): PetTrip? {
        val id = saved.text("id") ?: return null
        val tripPet = saved.text("petId") ?: return null
        val land = lands.find { it.id == saved.text("biomeId") } ?: return null
        val minutes = (saved.number("durationMinutes") ?: 15).toInt()
        val length = tripLengths.find { it.minutes == minutes } ?: tripLengths.first()
        val isLoved = saved["affinityBonus"] == true
        val hasSnack = saved["snackPacked"] == true
        // The same every time it is worked out, so a second try finds the same prizes.
        val luck = Random(id.hashCode())
        val foundTreasure = luck.nextInt(100) < length.treasure
        val foundGear = luck.nextInt(100) < length.gear
        val stories = (postcards[land.id]?.get("stories") as? List<*>).orEmpty().size
        return PetTrip(
            id = id, petId = tripPet,
            petName = pets.find { it.id == tripPet }?.name ?: petName(tripPet, homemadePetsIn(household)),
            landId = land.id, minutes = minutes,
            endsAt = Instant.ofEpochMilli(saved.number("endTime") ?: 0),
            pay = land.pays(length, isLoved, hasSnack),
            asked = land.asks(length, isLoved, hasSnack),
            story = if (stories > 0) luck.nextInt(stories) else 0,
            treasure = if (foundTreasure) treasures[land.id]?.text("name") else null,
            gear = if (foundGear) builtInLands.first { it.text("id") == land.id }["exclusiveGear"].asFields()?.text("name") else null,
        )
    }
}
