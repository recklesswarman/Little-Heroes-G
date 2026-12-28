package com.littleheroes.core.data

import kotlinx.coroutines.flow.Flow

/** What a parent can make for the kids. [list] is where the household keeps them, and [soldAs] how the shop sells them. */
enum class StudioKind(internal val list: String, internal val soldAs: String?) {
    Weapon("parentCustomWeapons", "digital_gear"),
    PetGear("parentCustomGear", "digital_gear"),
    Furniture("parentCustomFurniture", "hq_furniture"),
    Toy("parentCustomToys", "digital_gear"),
    Snack("parentCustomFood", "digital_gear"),
    Villain("parentCustomBosses", null),
}

/** How the kids get it. */
enum class StudioWay(internal val key: String) { Gift("instant_gift"), Shop("hero_shop"), Goal("habit_bounty") }

/** Something a parent made. */
data class StudioThing(
    val id: String,
    val kind: StudioKind,
    val name: String,
    val picture: String,
    /** Null for a villain, who just joins the brushing battle. */
    val way: StudioWay?,
    /** What it costs in the shop, or what beating a villain pays. */
    val coins: Long,
    /** The kid it is for, or null for all of them. */
    val heroId: String? = null,
)

/** Where pet gear sits. [key] is the web's name. */
enum class GearPlace(internal val key: String, internal val icon: String) { Head("head", "crown"), Back("back", "shield"), Chest("chest", "security"), Feet("feet", "sprint") }

/** What gear and weapons help with. */
enum class GearHelp(internal val key: String, internal val label: String) {
    Hits("damage_boost", "AR Boss Damage"), Coins("coin_boost", "Habit Coins"), Xp("xp_boost", "Quest XP"), Speed("speed_boost", "Runway & Habit Speed"), Defense("defense_boost", "Pet Defense & Vitality")
}

enum class HqPlace(internal val key: String, internal val icon: String) { Bed("bed", "🛏️"), Desk("desk", "💻"), PetLounge("petLounge", "🛋️"), Rug("rug", "🌈"), Decor("decor", "🏆") }

/** Something new for the kids. [id] stays the same when giving it is tried again. */
data class NewThing(
    val id: String,
    val kind: StudioKind,
    val name: String,
    val story: String,
    /** What Rex says about it. */
    val voice: String,
    val madeBy: String,
    val picture: String,
    /** A gift or for the shop. Rewards for a habit don't reach the kids yet. */
    val way: StudioWay,
    /** The price in the shop. */
    val coins: Long,
    /** Null for all kids. */
    val heroId: String?,
    val color: String = "#06b6d4",
    val glow: String = "none",
    val place: GearPlace = GearPlace.Head,
    val help: GearHelp = GearHelp.Hits,
    val percent: Int = 25,
    val hqPlace: HqPlace = HqPlace.Bed,
    /** The web's name for its shape. */
    val shape: String = "",
    /** The [StudioLook] it started from, unless it has a picture of its own. */
    val lookId: String? = null,
)

/** A ready-made thing to start from. */
data class StudioLook(
    val id: String, val kind: StudioKind, val name: String, val story: String, val voice: String, val picture: String, val coins: Long, val percent: Int,
    val place: GearPlace, val help: GearHelp, val hqPlace: HqPlace, val shape: String,
) {
    companion object {
        val all: List<StudioLook> by lazy { studioLooks() }
    }
}

interface StudioRepository {
    /**
     * Asks the family's own server to paint [idea], and only then. It gets the words and what kind of
     * thing it is, never a photo or a name. Null when it can't, so the ready-made picture stays.
     */
    suspend fun paint(kind: StudioKind, idea: String): String?

    /** A photo of a drawing, made small. It goes only to the family's own folder, when the thing is given. */
    suspend fun pictureOf(photo: ByteArray): String?

    /** Topics the family doesn't want to talk about. */
    val blockedTopics: Flow<List<String>>

    /**
     * Gives it to the kids or puts it in the shop. [Reason.Refused] when a kid shouldn't read its words, for
     * a kind the app can't make yet, or for a price below 1.
     */
    suspend fun give(thing: NewThing)

    /** Newest first. Without what was taken back. */
    val things: Flow<List<StudioThing>>

    /** Nobody can get it any more. Kids keep what they have, and a gift that is still wrapped goes back. */
    suspend fun takeBack(thing: StudioThing)
}
