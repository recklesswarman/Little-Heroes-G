package com.littleheroes.core.data

import com.littleheroes.core.contract.WebData
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID

/*
 * What a kid can explore on the map's island: secrets to find, what a parent put there, and toys.
 */

enum class Season {
    Spring, Summer, Autumn, Winter;

    internal val key get() = name.lowercase()
    val next get() = entries[(ordinal + 1) % entries.size]
}

/** [type] is the server's name for finding one, and [saved] the list in the profile that remembers it. */
enum class PlaceKind(internal val type: String, internal val saved: String) {
    Secret("world_secret", "discoveredSecrets"),
    Chest("world_chest", "unlockedChestIds"),
    Landmark("custom_landmark", "claimedLandmarkIds"),
}

/** Something on the island that pays once, when the kid finds or opens it. */
data class IslandPlace(
    val id: String,
    val kind: PlaceKind,
    val name: String,
    /** What to read before it is found: the clue, or a parent's own words. */
    val clue: String,
    /** What to read once it is found. Empty when nobody wrote anything. */
    val found: String,
    val coins: Long,
    val sparks: Long,
    /** These wait for a parent's yes. */
    val goldPoints: Long,
    val isFound: Boolean,
    /** Where the web's 3D island has it: both from -40 to 40, west to east and south to north. */
    val east: Float,
    val north: Float,
    /** Good days in a row that open a chest. 0 for everything else. */
    val daysNeeded: Int = 0,
    /** A type from the web's LANDMARK_ARCHETYPES, for landmarks. */
    val look: String? = null,
)

/** Toys never run out. [counter] is where the profile counts them. */
enum class IslandToy(internal val counter: String) {
    Tree("applesHarvested"), Falls("waterfallSplashes"), Chimes("chimesPlayed")
}

data class Island(
    val season: Season,
    val places: List<IslandPlace>,
    val toys: Map<IslandToy, Long>,
    /** The kid's good days in a row. */
    val days: Int,
)

interface IslandRepository {
    /** Of the kid who is playing. */
    val island: Flow<Island>

    /** Finds a secret, opens a chest or visits a landmark. It stays found. Throws when the server says no. */
    suspend fun find(place: IslandPlace): Recorded

    /** Counts at once. A shaken tree also pays a few coins, up to the server's limit for a day. */
    fun play(toy: IslandToy)

    /** The kid's own weather for the island. */
    fun changeSeason(season: Season)
}

private val secrets by lazy { (fromJson(WebData.load("map_secrets")) as List<*>).mapNotNull { it.asFields() } }

/** The web's rule: the season a kid or parent picked for the map, or the one outside. */
internal fun seasonOf(profile: Fields, map: Fields?, today: LocalDate): Season {
    val picked = profile["worldMapProgress"].asFields()?.text("season") ?: map?.text("season")
    return Season.entries.find { it.key == picked } ?: when (today.monthValue) {
        in 3..5 -> Season.Spring
        in 6..8 -> Season.Summer
        in 9..11 -> Season.Autumn
        else -> Season.Winter
    }
}

/** What was found, from the profile. Before kids had their own list, it stood in the household (`normalizeHeroWorldMapProgress`). */
private fun foundBy(profile: Fields, map: Fields): Map<PlaceKind, Set<String>> {
    val own = profile["worldMapProgress"].asFields()
    fun ids(kind: PlaceKind) = (own ?: map)[kind.saved].let { (it as? List<*>).orEmpty().mapNotNull { id -> id as? String }.toSet() }
    fun old(list: String, mark: String) =
        if (own != null) emptySet() else map.items(list).filter { it[mark] == true }.mapNotNull { it.text("id") }.toSet()
    return mapOf(
        PlaceKind.Secret to ids(PlaceKind.Secret),
        PlaceKind.Chest to ids(PlaceKind.Chest) + old("parentHiddenChests", "unlocked"),
        PlaceKind.Landmark to ids(PlaceKind.Landmark) + old("customLandmarks", "claimed"),
    )
}

private fun Fields.items(key: String): List<Fields> = (this[key] as? List<*>).orEmpty().mapNotNull { it.asFields() }

private fun Fields.isFor(kidId: String) = (text("targetChildProfile") ?: "all").let { it == "all" || it == kidId }

/** Reads better than two dashes, and is read aloud better. */
private fun String.withoutDashes() = replace(" -- ", ": ")

internal class HouseholdIsland(
    private val home: KidHome,
    private val activities: ActivityRepository,
    wallet: Flow<Doc>,
) : IslandRepository {
    private val map: Flow<Fields> = home.forPlayer { path, _ ->
        home.documents.watch(path, "worldAdventureMap").map { it.value?.get("worldAdventureMap").asFields().orEmpty() }
    }

    /** What the server pays, by activity and then by item. A null item is the rule for all the others. */
    private val rules: Flow<Map<String, Map<String?, Fields>>> = home.forPlayer { path, _ ->
        combine(PlaceKind.entries.map { kind -> home.documents.watchAll("$path/reward_rules", "activityType" to kind.type) }) { all ->
            PlaceKind.entries.zip(all).associate { (kind, seen) ->
                kind.type to seen.value.map { it.fields }.filter { it["active"] != false }.associateBy { it.text("activityId") }
            }
        }
    }

    /** Toys that already paid today. */
    private val paidToys: Flow<Fields?> = wallet.map { it.fields["activityCounts"].asFields()?.get(TOY).asFields() }

    override val island: Flow<Island> = combine(home.hero, map, rules) { profile, map, rules ->
        islandOf(home.playingKid().id, profile, map, rules, home.now())
    }.distinctUntilChanged()

    /** Not tied to the screen: a kid who walks away must not leave a paid secret hidden. */
    override suspend fun find(place: IslandPlace): Recorded = home.scope.async { runCatching { findNow(place) } }.await().getOrThrow()

    private suspend fun findNow(place: IslandPlace): Recorded {
        val kid = home.playingKid()
        val before = foundBy(kid.fields, map.first())
        // The kid's first own find takes along what the household already had.
        val old = if (kid.fields["worldMapProgress"].asFields() == null) before else emptyMap()
        // The same ID as the web's, so two tablets on one day can't both be paid.
        val done = activities.record(
            Activity(place.kind.type, place.id, place.name, cycleId = today().toString(), taskId = place.id, goldPoints = place.goldPoints),
        )
        val found = PlaceKind.entries.associateWith { old[it].orEmpty() + setOfNotNull(place.id.takeIf { _ -> it == place.kind }) }
        home.updateHero(
            found.filterValues { it.isNotEmpty() }.map { (kind, ids) -> "worldMapProgress.${kind.saved}" to Also(ids.toList()) }.toMap(),
            kidId = kid.id,
        )
        return done
    }

    override fun play(toy: IslandToy) {
        home.updateHero(mapOf("worldMapProgress.toyBoxInteractions.${toy.counter}" to Plus(1)))
        // As on the web, only apples are worth coins.
        if (toy == IslandToy.Tree) home.scope.launch { payForApple() }
    }

    /** Only worth a try when the server would pay: a shake too many isn't something a parent has to hear about. */
    private suspend fun payForApple() {
        val paid = paidToys.first()
        val today = today().toString()
        val count = if ((paid?.text("day") ?: "") >= today) paid?.number("count") ?: 0 else 0
        if (count >= APPLES_A_DAY) return
        try {
            home.run("recordActivity", "activityType" to TOY, "activityId" to "apple", "taskId" to "apple", "cycleId" to "toy_${UUID.randomUUID()}")
        } catch (_: HeroException) {
            // Shaking the tree is fun without coins too.
        }
    }

    override fun changeSeason(season: Season) = home.updateHero(mapOf("worldMapProgress.season" to season.key))

    private suspend fun today(): LocalDate = home.now().atZone(home.clock.first().zone).toLocalDate()

    private companion object {
        const val TOY = "toy_box"

        /** DAILY_CAPS in scripts/ledger/seed_ledger.mjs. */
        const val APPLES_A_DAY = 30L
    }
}

private fun islandOf(kidId: String, profile: Fields, map: Fields, rules: Map<String, Map<String?, Fields>>, now: Instant): Island {
    val season = seasonOf(profile, map, now.atZone(ZoneId.systemDefault()).toLocalDate())
    val found = foundBy(profile, map)

    fun place(kind: PlaceKind, item: Fields, clue: String, words: String, coins: Long, sparks: Long): IslandPlace? {
        val id = item.text("id") ?: return null
        val spot = item["coordinates"].asFields().orEmpty()
        // The item's own rule, or else the one for its kind, just as the server picks it.
        val rule = rules[kind.type]?.let { it[id] ?: it[null] }
        val pays = rule?.number("tokens") ?: coins
        return IslandPlace(
            id = id, kind = kind, name = item.text("name") ?: item.text("title") ?: id,
            clue = clue.withoutDashes(), found = words.withoutDashes(),
            coins = pays, sparks = rule?.number("sparks") ?: sparks, goldPoints = rule?.number("points") ?: ((pays + 1) / 2),
            isFound = id in found.getValue(kind),
            east = (spot["x"] as? Number)?.toFloat() ?: 0f, north = (spot["z"] as? Number)?.toFloat() ?: 0f,
            daysNeeded = if (kind == PlaceKind.Chest) (item.number("requiredStreak") ?: 3).coerceIn(1, 999).toInt() else 0,
            look = item.text("type").takeIf { kind == PlaceKind.Landmark },
        )
    }

    val places = secrets.filter { (it.text("seasonId") ?: season.key) == season.key }.mapNotNull {
        place(PlaceKind.Secret, it, it.text("hint").orEmpty(), it.text("speechDiscovery").orEmpty(), it.number("rewardCoins") ?: 0, it.number("rewardSparks") ?: 15)
    } + map.items("parentHiddenChests").filter { it.isFor(kidId) }.mapNotNull {
        place(PlaceKind.Chest, it, it.text("description").orEmpty(), "", it.number("rewardCoins") ?: 100, it.number("rewardSparks") ?: 50)
    } + map.items("customLandmarks").filter { it.isFor(kidId) }.mapNotNull {
        place(PlaceKind.Landmark, it, it.text("description").orEmpty(), it.text("voiceLine").orEmpty(), it.number("rewardCoins") ?: 25, it.number("rewardSparks") ?: 10)
    }
    val toys = profile["worldMapProgress"].asFields()?.get("toyBoxInteractions").asFields().orEmpty()
    // The web counts won battles here. Days in a row of brushing are what a kid sees as good days, so the better one counts.
    val days = maxOf(profile.number("streak") ?: 1, profile["brushStreakData"].asFields()?.number("count") ?: 0, profile.number("brushStreak") ?: 0)
    return Island(season, places.distinctBy { it.kind to it.id }, IslandToy.entries.associateWith { (toys.number(it.counter) ?: 0).coerceAtLeast(0) }, days.coerceIn(1, 99_999).toInt())
}
