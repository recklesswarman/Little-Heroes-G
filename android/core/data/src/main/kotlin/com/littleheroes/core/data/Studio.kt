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

/** What playing with a toy gives a pet. */
enum class PetNeed(internal val key: String) { Joy("joy"), Energy("energy"), Hunger("hunger"), All("all") }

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
    /** A villain just joins the battle. */
    val way: StudioWay,
    /** The price in the shop, or what beating a villain pays. */
    val coins: Long,
    /** Null for all kids. */
    val heroId: String?,
    /** For [StudioWay.Goal]: what to do, and for how many days in a row. */
    val goalHabit: GoalHabit = GoalHabit.BrushTeeth,
    val goalDays: Int = 3,
    val color: String = "#06b6d4",
    val glow: String = "none",
    val place: GearPlace = GearPlace.Head,
    val help: GearHelp = GearHelp.Hits,
    val percent: Int = 25,
    val hqPlace: HqPlace = HqPlace.Bed,
    /** What a toy gives, [percent] of it. */
    val need: PetNeed = PetNeed.Joy,
    /** What one bite of a snack gives, in percent. */
    val tummy: Int = 35,
    val energy: Int = 20,
    val happy: Int = 20,
    /** How many bites one buy or gift has. */
    val servings: Int = 3,
    /** How long the battle with a villain takes. */
    val seconds: Int = 120,
    /** The web's name for its shape. */
    val shape: String = "",
    /** The [StudioLook] it started from, unless it has a picture of its own. */
    val lookId: String? = null,
)

/** A ready-made thing to start from. */
data class StudioLook(
    val id: String, val kind: StudioKind, val name: String, val story: String, val voice: String, val picture: String, val coins: Long, val percent: Int,
    val place: GearPlace, val help: GearHelp, val hqPlace: HqPlace, val shape: String, val need: PetNeed = PetNeed.Joy,
) {
    companion object {
        val all: List<StudioLook> by lazy { studioLooks() }
    }
}

/** What beating a villain can pay, as in the web's Studio. */
val VILLAIN_COINS = 20L..120L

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

    /** The habits a goal can have: what the family does, and nothing that rests on days without school. */
    val goalHabits: Flow<List<GoalHabit>>

    /**
     * Gives it to the kids, puts it in the shop or sets it as a goal. [Reason.Refused] when a kid shouldn't read its words, for
     * or for an amount outside what the web offers.
     */
    suspend fun give(thing: NewThing)

    /** Newest first. Without what was taken back. */
    val things: Flow<List<StudioThing>>

    /** By the ID of a gift, the kids who never got it, such as one who joined later. Empty while that isn't known. */
    val notReceived: Flow<Map<String, List<String>>>

    /** Gives a gift to exactly the kids who haven't got it, in a wrapped box. */
    suspend fun giveAgain(thing: StudioThing)

    /** Nobody can get it any more, and a goal for it ends. Kids keep what they have, and a gift that is still wrapped goes back. */
    suspend fun takeBack(thing: StudioThing)
}
