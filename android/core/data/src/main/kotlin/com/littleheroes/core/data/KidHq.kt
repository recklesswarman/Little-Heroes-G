package com.littleheroes.core.data

import kotlinx.coroutines.flow.Flow

/** A kid's own room, with everything they won and collected. */
data class KidHq(
    val kid: Kid,
    val coins: Long,
    /** The pet that is with the kid. */
    val buddy: Pet,
    /** The parts of the pet that have something on, and how good it is, 1 to 5. */
    val wearing: Map<GearPart, Int>,
    /** The rooms to choose from, all of them the kid's. */
    val rooms: List<HqRoom>,
    val roomId: String,
    val isNight: Boolean,
    val furniture: List<Furniture>,
    /** Four places for trophies. Null is an empty place. */
    val shelf: List<String?>,
    /** Only what the kid won. */
    val trophies: List<Trophy>,
    /** What the kid got in the shop only to have: badges, trophies, stickers and treasure. */
    val collection: List<Trophy>,
    val treasures: List<Treasure>,
    val badges: List<BrushingBadge>,
    val villains: List<Villain>,
    val weapons: List<KidItem>,
    val brushingDays: Int,
    val questsDone: Int,
    /** What the pet has on, to draw on it. */
    val wears: List<PetGear> = emptyList(),
) {
    fun placed(spot: HqSpot): Furniture? = furniture.find { it.spot == spot && it.isPlaced }
}

data class HqRoom(val id: String, val name: String, val description: String)

/** Where furniture goes, one piece each. */
enum class HqSpot(internal val slot: String) { Bed("bed"), PetSpot("petLounge"), Desk("desk"), Light("decor"), Rug("rug") }

/** What wins a piece of furniture for free. */
enum class HqGoal { BrushingDays, Quests, Dances, PetTrips, HeroLevel, LearningStars, MathGame, ScienceGame, Villains, CavityKnight }

data class Furniture(
    val id: String,
    val spot: HqSpot,
    val name: String,
    val description: String,
    /** Null when the app draws it. */
    val picture: String?,
    val costCoins: Long,
    val isOwned: Boolean,
    val isPlaced: Boolean,
    /** Another way to get it than with coins. */
    val goal: HqGoal? = null,
    /** How many times, or which level. */
    val goalCount: Int = 0,
    /** The kid reached the goal, so it is free now. */
    val isWon: Boolean = false,
    /** Pets jump on it. */
    val isBouncy: Boolean = false,
    /** Set by a parent who made it. */
    val comfort: Int = 15,
) {
    /** What the web gives each time a pet uses it. */
    val restXp: Long get() = Math.round(15 * (1 + comfort / 100.0))
}

/** The app has its own words for each. [count] is how many times, for trophies that count. */
data class Trophy(
    val id: String, val picture: String, val count: Int = 0,
    /** The villain it came from. */
    val villainId: String? = null,
    /** Its name and words, when it came from the shop. */
    val title: String? = null,
    val description: String = "",
)

data class Treasure(val id: String, val name: String, val rarity: String, val landId: String, val landName: String, val isFound: Boolean)

data class BrushingBadge(val id: String, val name: String, val description: String, val isEarned: Boolean)

data class Villain(
    val id: String,
    /** Its friendly name once it was cleaned up. */
    val name: String,
    val picture: String,
    val timesCleaned: Int,
    /** The fastest full scrub, in tenths of a second. */
    val bestTenths: Long? = null,
)

interface KidHqRepository {
    fun hq(heroId: String): Flow<KidHq>

    suspend fun moveTo(heroId: String, room: HqRoom)

    suspend fun setNight(heroId: String, isNight: Boolean)

    /** Puts something the kid has in the room. */
    suspend fun place(heroId: String, furniture: Furniture)

    /** Pays for it and puts it in the room. Retry with the same [tryId], so it isn't paid for twice. */
    suspend fun buy(heroId: String, furniture: Furniture, tryId: String)

    /** Gets something the kid won, for free, and puts it in the room. */
    suspend fun take(heroId: String, furniture: Furniture)

    /** Puts a trophy on the shelf. It leaves the place it was on. */
    suspend fun show(heroId: String, trophyId: String, place: Int)

    /** The pet rests on a piece of furniture. False when resting paid enough for one day. */
    suspend fun rest(heroId: String, petId: String, furniture: Furniture, tryId: String): Boolean
}
