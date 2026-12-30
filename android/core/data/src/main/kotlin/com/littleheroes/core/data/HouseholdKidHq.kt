package com.littleheroes.core.data

import com.littleheroes.core.contract.WebData
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapNotNull
import java.time.Instant
import kotlin.coroutines.CoroutineContext

private fun webList(name: String): List<Fields> = (fromJson(WebData.load(name)) as List<*>).mapNotNull { it.asFields() }

private val rooms by lazy {
    webList("hq_rooms").map { HqRoom(it.text("id").orEmpty(), it.text("shortName") ?: it.text("name").orEmpty(), it.text("desc").orEmpty()) }
}
private val builtInFurniture by lazy { webList("hq_furniture") }
private val bosses by lazy { webList("bosses") }
private val badges by lazy { webList("dental_badges") }
private val lands by lazy { webList("trip_lands").associate { it.text("id") to it.text("name").orEmpty() } }
private val treasures by lazy { webList("trip_treasures") }
private val moveIds by lazy { webList("pet_moves").mapTo(mutableSetOf("circuit_full")) { it.text("id").orEmpty() } }
private val secretsByLand by lazy {
    webList("map_secrets").filter { it.text("seasonId") == null }.groupBy({ it.text("biomeId") }, { it.text("id") })
}

/** The web's name for a goal is what it is about and how many times. */
private val goals = mapOf(
    "_day_brush_streak" to HqGoal.BrushingDays, "_chores_completed" to HqGoal.Quests, "dance_party_" to HqGoal.Dances,
    "pet_expedition_" to HqGoal.PetTrips, "pet_level_" to HqGoal.HeroLevel, "learning_streak_" to HqGoal.LearningStars,
    "learning_math_" to HqGoal.MathGame, "learning_science_" to HqGoal.ScienceGame, "boss_defeat_" to HqGoal.Villains,
    "boss_cavity_knight" to HqGoal.CavityKnight,
)

/** As many finished things as the web looks at. */
private const val LOGS = 200L

/** What every kid starts next to (createDefaultHeroHQ in src/data/heroHQDefaults.js). */
private const val FIRST_TROPHY = "rookie_hero_crest"
private const val SHELF_PLACES = 4

internal class HouseholdKidHq(
    private val documents: Documents,
    private val account: StateFlow<Account>,
    private val ledger: Ledger,
    private val background: CoroutineContext,
    private val now: () -> Instant,
    private val pets: KidPetsRepository,
    private val shop: KidShopRepository,
) : KidHqRepository {
    @OptIn(ExperimentalCoroutinesApi::class)
    override fun hq(heroId: String): Flow<KidHq> = account.map { (it as? Account.Ready)?.householdCode }.distinctUntilChanged().flatMapLatest { code ->
        if (code == null) emptyFlow() else hqOf("households/$code", heroId)
    }

    private fun hqOf(path: String, heroId: String): Flow<KidHq> {
        val room = combine(
            documents.watch("$path/heroes/$heroId").mapNotNull { it.value },
            documents.watch("$path/wallets/$heroId", "heroLevel").map { it.value.orEmpty() },
            documents.watchAll("$path/inventory", "ownerId" to heroId),
            documents.watchAll("$path/catalog", "kind" to "hq_furniture"),
            documents.watchHousehold(path, "parentCustomFurniture", CRATES).map { it.value.orEmpty() },
        ) { profile, wallet, owned, catalog, household ->
            if (catalog.value.isEmpty() && catalog.fromCache) null
            else Room(heroId, profile, wallet, owned.value.unwrapped(heroId, household[CRATES]).map { it.fields }, catalog.value.map { it.fields }, household["parentCustomFurniture"])
        }.mapNotNull { it }
        val logs = documents.watchAll("$path/task_logs", orderBy = "completedAt" to true, limit = LOGS)
            .map { all -> all.value.map { it.fields }.filter { it.text("heroId") == heroId } }
        return combine(room, logs, pets.pets(heroId), shop.shop(heroId)) { mine, done, pets, shop ->
            mine.hq(done, pets, shop.items)
        }.distinctUntilChanged().flowOn(background)
    }

    override suspend fun moveTo(heroId: String, room: HqRoom) = save(heroId, "activeTheme" to room.id)

    override suspend fun setNight(heroId: String, isNight: Boolean) = save(heroId, "isNightMode" to isNight)

    override suspend fun place(heroId: String, furniture: Furniture) =
        save(heroId, "placedFurniture" to mapOf(furniture.spot.slot to furniture.id))

    override suspend fun buy(heroId: String, furniture: Furniture, tryId: String) = getting(heroId, furniture) {
        ledger.run(it, "purchase", "heroId" to heroId, "kind" to "hq_furniture", "itemId" to furniture.id, "clientUuid" to tryId)
    }

    override suspend fun take(heroId: String, furniture: Furniture) = getting(heroId, furniture) {
        ledger.run(
            it, "grantItem", "heroId" to heroId, "kind" to "hq_furniture", "itemId" to furniture.id,
            "reason" to "hq_milestone", "uniqueSuffix" to "hq_milestone_${heroId}_${furniture.id}",
        )
    }

    private suspend fun getting(heroId: String, furniture: Furniture, get: suspend (code: String) -> Unit) {
        try {
            get(account.ready().householdCode)
        } catch (e: HeroException) {
            // Got on another tablet a moment ago.
            if (!e.isAlreadyOwned) throw e
        }
        place(heroId, furniture)
    }

    override suspend fun show(heroId: String, trophyId: String, place: Int) = heroErrors {
        documents.edit(profile(heroId), "hq") { saved ->
            val hq = saved.asFields().orEmpty()
            val shelf = shelfIn(hq).mapIndexed { i, id -> if (i == place) trophyId else id?.takeIf { it != trophyId } }
            hq + ("featuredTrophyIds" to shelf)
        }
    }

    override suspend fun rest(heroId: String, petId: String, furniture: Furniture, tryId: String): Boolean {
        heroErrors {
            documents.edit(profile(heroId), "petSanctuary") { saved ->
                withNeeds(saved, petId, needsAt(saved, petId, now()).plus(energy = maxOf(10, Math.round(furniture.comfort * 0.8f))), now())
            }
        }
        val answer = try {
            ledger.run(
                account.ready().householdCode, "recordActivity", "heroId" to heroId, "activityType" to "bonus_xp", "activityId" to "xp",
                "cycleId" to "xp_$tryId", "requestedXp" to furniture.restXp,
            )
        } catch (e: HeroException) {
            if (e.serverMessage?.contains("daily cap") != true) throw e
            return false
        }
        // Past the daily limit the server says yes but pays nothing.
        return answer["alreadyPaidToday"] != true
    }

    private fun profile(heroId: String) = "households/${account.ready().householdCode}/heroes/$heroId"

    private suspend fun save(heroId: String, change: Pair<String, Any?>) =
        heroErrors { documents.merge(profile(heroId), mapOf("hq" to mapOf(change))) }
}

private fun shelfIn(hq: Fields): List<String?> {
    val saved = (hq["featuredTrophyIds"] as? List<*>) ?: listOf(FIRST_TROPHY)
    return List(SHELF_PLACES) { i -> (saved.getOrNull(i) as? String)?.ifEmpty { null } }
}

/** Port of computeHeroHQProgressionStats in src/data/heroHQDefaults.js, from what the server and the profile have. */
private class Progress(profile: Fields, wallet: Fields, done: List<Fields>) {
    val brushingDays = maxOf(profile["brushStreakData"].asFields()?.number("count") ?: 0, profile.number("brushStreak") ?: 0).coerceIn(0, 99_999).toInt()
    val quests = done.size + (profile.number("choresCompletedCount") ?: 0).coerceIn(0, 99_999).toInt()
    val dances = done.count { it.text("category") == "gross_motor" || it.text("taskId") in moveIds }
    val album = profile["cleanseAlbum"].asFields().orEmpty().mapValues { it.value.asFields().orEmpty() }
    private val battles = profile.list("dentalBattleHistory").mapNotNull { it.asFields() }
    val cleaned = profile.list("colosseumBossesDefeated").mapTo(mutableSetOf()) { it.toString() } + album.filterValues { (it.number("cleansedCount") ?: 0) > 0 }.keys
    val villains = maxOf(battles.size, cleaned.size)
    val badges = ((profile["dentalBadges"] as? List<*>) ?: listOf("enamel_guardian")).mapTo(mutableSetOf()) { it.toString() }
    // The last three keep what a kid won from an older villain that isn't in battles anymore.
    val knight = setOf("cavity_knight", "sugarfang").any { id -> id in cleaned || battles.any { it.text("bossId") == id } } || "cavity_crusher" in badges
    val trips = profile.list("expeditionHistory").size
    val found = profile.list("unlockedArtifacts").mapNotNull { it.asFields()?.text("id") }.toSet()
    val heroLevel = (wallet.number("heroLevel") ?: 1).coerceIn(1, 999).toInt()
    private val games = profile["gameMasteryMap"].asFields().orEmpty().mapNotNull { (id, game) -> game.asFields()?.let { id.lowercase() to it } }
    private val played = games.filter { (_, game) -> (game.number("stars") ?: 0) > 0 || (game.number("completedCount") ?: 0) > 0 }.map { it.first }
    val stars = games.sumOf { (it.second.number("stars") ?: 0).coerceIn(0, 999) }.toInt()
    val hasLearned = played.isNotEmpty() || stars >= 3
    val hasMath = played.any { Regex("math|number_galaxy|counting_castle").containsMatchIn(it) }
    val hasScience = played.any { "science" in it }
    val hasHardStars = profile.text("gameDifficulty") == "hard" && games.any { (it.second.number("stars") ?: 0) >= 3 }
    val won = profile.list("unlockedTrophyIds").mapTo(mutableSetOf()) { it.toString() }
    val spotlessZones = maxOf(
        profile.number("flawlessZonesBest") ?: 0, profile.number("flawlessZoneCount") ?: 0, profile.number("flawlessZones") ?: 0,
        if (album.values.any { (it.number("flawlessCount") ?: 0) > 0 }) 4 else 0,
    )
    private val secrets = profile["worldMapProgress"].asFields()?.list("discoveredSecrets").orEmpty().toSet()
    val hasWholeLand = secretsByLand.values.any { ids -> ids.isNotEmpty() && ids.all { id -> id != null && id in secrets } }

    fun reached(goal: HqGoal, count: Int) = when (goal) {
        HqGoal.BrushingDays -> brushingDays >= count
        HqGoal.Quests -> quests >= count
        HqGoal.Dances -> dances >= count
        HqGoal.PetTrips -> trips >= count
        HqGoal.HeroLevel -> heroLevel >= count
        HqGoal.LearningStars -> stars >= count
        HqGoal.MathGame -> hasMath
        HqGoal.ScienceGame -> hasScience
        HqGoal.Villains -> villains >= count
        HqGoal.CavityKnight -> knight
    }
}

private fun Fields.list(key: String): List<Any> = (this[key] as? List<*>).orEmpty().filterNotNull()

private class Room(
    private val heroId: String, private val profile: Fields, private val wallet: Fields,
    owned: List<Fields>, catalog: List<Fields>, private val fromParents: Any?,
) {
    private val hq = profile["hq"].asFields() ?: profile["heroHQ"].asFields().orEmpty()
    private val placed = (hq["placedFurniture"] ?: hq["equippedFurniture"]).asFields().orEmpty()
    private val mine = owned.filter { it.text("kind") == "hq_furniture" && (it.number("qty") ?: 0) > 0 }.mapTo(mutableSetOf()) { it.text("itemId") }
    private val prices = catalog.filter { it["active"] != false }.associate { it.text("itemId") to (it.number("costCoins") ?: 0) }

    fun hq(done: List<Fields>, pets: KidPets, shop: List<KidItem>): KidHq {
        val progress = Progress(profile, wallet, done)
        val trophies = trophies(progress)
        val collection = shop.filter { it.use == ItemUse.Collect && it.isOwned }
            .map { Trophy(it.id, it.picture.orEmpty(), title = it.title, description = it.description) }
        val canShow = (trophies + collection).mapTo(mutableSetOf()) { it.id }
        return KidHq(
            kid = pets.kid, coins = pets.coins, buddy = pets.buddy,
            wearing = pets.gear.filter { it.isWorn }.associate { it.part to it.level },
            wears = pets.gear.filter { it.isWorn },
            rooms = rooms,
            roomId = (hq.text("activeTheme") ?: hq.text("themeId")).takeIf { id -> rooms.any { it.id == id } } ?: rooms.first().id,
            isNight = hq["isNightMode"] == true,
            furniture = furniture(progress),
            // A trophy can leave the list, for example when a streak ends.
            shelf = shelfIn(hq).map { id -> id?.takeIf { it in canShow } },
            trophies = trophies,
            collection = collection,
            treasures = treasures.map {
                val land = it.text("biomeId").orEmpty()
                Treasure(it.text("id").orEmpty(), it.text("name").orEmpty(), it.text("rarity").orEmpty(), land, lands[land].orEmpty(), it.text("id") in progress.found)
            },
            badges = badges.map { BrushingBadge(it.text("id").orEmpty(), it.text("name").orEmpty(), it.text("desc").orEmpty(), it.text("id") in progress.badges) },
            villains = villains(progress),
            weapons = shop.filter { it.use == ItemUse.Battle },
            brushingDays = progress.brushingDays,
            questsDone = progress.quests,
        )
    }

    private fun furniture(progress: Progress): List<Furniture> {
        val made = byId(fromParents).values.filter { (it.text("targetChildProfile") ?: "all") in setOf("all", heroId) || it.text("id") in mine }
        val all = (builtInFurniture + made).mapNotNull { item ->
            val id = item.text("id") ?: return@mapNotNull null
            val spot = HqSpot.entries.find { it.slot == item.text("slot") } ?: return@mapNotNull null
            val isFree = item["unlockedByDefault"] == true
            val isOwned = isFree || id in mine
            val price = prices[id] ?: 0
            val saved = item.text("milestoneRequirement")
            val goal = goals.entries.find { saved != null && it.key in saved }?.value
            val count = saved?.filter { it.isDigit() }?.toIntOrNull() ?: 0
            if (!isOwned && price <= 0 && goal == null) return@mapNotNull null
            Furniture(
                id = id, spot = spot, name = item.text("name") ?: item.text("title") ?: id, description = item.text("desc").orEmpty(),
                picture = item.picture("thumbnail") ?: item.picture("image") ?: item.text("modelUrl")?.takeIf { "/kenney/" in it || "/littleheroes/" in it }
                    ?.let { "$WEB_ORIGIN/assets/rewards/seed${it.removeSuffix(".glb")}.webp" },
                costCoins = price, isOwned = isOwned, isPlaced = false, goal = goal, goalCount = count,
                isWon = !isOwned && goal != null && progress.reached(goal, count),
                isBouncy = item.text("interactiveType") == "trampoline_bounce",
                comfort = (item.number("comfortBuffPercent") ?: item.number("comfort") ?: 15).coerceIn(1, 100).toInt(),
            )
        }
        val inRoom = HqSpot.entries.mapNotNull { spot ->
            val ofSpot = all.filter { it.spot == spot && it.isOwned }
            (ofSpot.find { it.id == placed.text(spot.slot) } ?: ofSpot.firstOrNull())?.id
        }
        return all.map { if (it.id in inRoom) it.copy(isPlaced = true) else it }
    }

    private fun villains(progress: Progress) = bosses.map { boss ->
        val id = boss.text("id").orEmpty()
        val entry = progress.album[id].orEmpty()
        val times = (entry.number("cleansedCount") ?: 0).coerceIn(0, 9_999).toInt().let { if (it == 0 && id in progress.cleaned) 1 else it }
        Villain(
            id = id,
            // "Minty Sugar Buddy 🍬" without its sign, and "The Plaque Kraken" without "The".
            name = if (times > 0) boss.text("cleansedTitle").orEmpty().replace(Regex("""[^\p{L}\p{N}'’ -]"""), "").trim() else boss.text("name").orEmpty().removePrefix("The "),
            picture = boss.picture(if (times > 0) "cleansedImage" else "image").orEmpty(),
            timesCleaned = times,
            bestTenths = entry.number("bestSpeedScrubMs")?.takeIf { it > 0 }?.let { (it + 50) / 100 },
        )
    }

    /** Port of getTrophiesForDisplay in src/data/heroHQData.js. */
    private fun trophies(progress: Progress): List<Trophy> = buildList {
        fun won(id: String, emoji: String, isWon: Boolean, count: Int = 0) {
            if (isWon) add(Trophy(id, trophyPicture(emoji), count))
        }
        won(FIRST_TROPHY, "🎖️", true)
        for (boss in bosses) {
            val id = boss.text("id").orEmpty()
            val trophy = boss.text("trophyRelicId") ?: "trophy_$id"
            if (id in progress.cleaned || trophy in progress.won) add(Trophy(trophy, boss.picture("cleansedImage").orEmpty(), villainId = id))
        }
        won("trophy_flawless_zones", "✨", progress.spotlessZones >= 1 || "trophy_flawless_zones" in progress.won)
        won("trophy_flawless_sweep", "🌟", progress.spotlessZones >= 4 || "trophy_flawless_sweep" in progress.won)
        won("trophy_dance_star", "⭐", progress.dances >= 1, progress.dances)
        won("trophy_scholar_owl", "🦉", progress.hasLearned)
        won("trophy_explorer_compass", "🧭", progress.trips >= 1, progress.trips)
        won("trophy_biome_cartographer", "🗺️", progress.hasWholeLand)
        won("trophy_realm_mastermind", "🧠", progress.hasHardStars)
        won("trophy_habit_flame", "🔥", progress.brushingDays >= 3, progress.brushingDays)
        won("trophy_chore_shield", "🛡️", progress.quests >= 3, progress.quests)
    }

    private fun trophyPicture(emoji: String) = mapOf("id" to "golden_champion_cup", "emoji" to emoji).itemPicture()
}
