package com.littleheroes.core.data

import kotlinx.coroutines.flow.Flow

/** The website's list for gear. Hero gear, badges and trophies are kept in it too, told apart by their category. */
private const val GEAR_LIST = "parentCustomGear"

/**
 * What a parent can make for the kids. [list] is where the household keeps them, and [soldAs] how the shop sells them.
 * [asked] is what the server's picture route calls it, and [category] tells apart kinds that share a list.
 */
enum class StudioKind(internal val list: String, internal val soldAs: String?, internal val asked: String, internal val category: String? = null) {
    Weapon("parentCustomWeapons", "digital_gear", "weapon"),
    HeroGear(GEAR_LIST, "digital_gear", "hero_gear", "Hero Gear"),
    PetGear(GEAR_LIST, "digital_gear", "pet_gear"),
    Badge(GEAR_LIST, "digital_gear", "badge", "Badges"),
    Trophy(GEAR_LIST, "digital_gear", "trophy", "Trophies"),
    Furniture("parentCustomFurniture", "hq_furniture", "furniture"),
    Toy("parentCustomToys", "digital_gear", "pet_toy"),
    Snack("parentCustomFood", "digital_gear", "snack"),
    Villain("parentCustomBosses", null, "villain");

    /** Pet gear holds what is in its list and isn't one of the others. */
    internal fun holds(saved: Fields): Boolean {
        val of = saved.text("category")
        return if (category != null) of == category else list != GEAR_LIST || entries.none { it.category == of && of != null }
    }
}

/** What came of asking for a picture. There is no stand-in: a failure says why. */
sealed interface Painting {
    /** [looks] has a villain's four pictures, [picture] being the first. */
    data class Made(val picture: String, val looks: List<String> = emptyList()) : Painting
    /** Too many at once, or the day's pictures are used up. */
    data object Limit : Painting
    data object Offline : Painting
    data object Failed : Painting
}

/** A thing's three names to pick from, its story and the line said about it. A piece that isn't fit for a kid is empty or left out. */
data class ThingWords(val names: List<String>, val story: String, val voice: String)

/**
 * The price and bonus the studio suggests, from the shop's own list (docs/sketches/ai-studio/HANDOFF.md, section 6).
 * Four steps, cheapest first. They never come from a model, and the parent can change both.
 */
object StudioPrices {
    /** Where a new thing starts. */
    const val FIRST_STEP = 1

    private val prices = mapOf(
        StudioKind.Weapon to listOf(120L, 220L, 340L, 460L),
        StudioKind.HeroGear to listOf(120L, 200L, 300L, 400L),
        StudioKind.PetGear to listOf(180L, 220L, 300L, 380L),
        StudioKind.Badge to listOf(90L, 150L, 220L, 300L),
        StudioKind.Trophy to listOf(120L, 200L, 300L, 380L),
        StudioKind.Furniture to listOf(80L, 120L, 160L, 220L),
        StudioKind.Toy to listOf(60L, 90L, 120L, 160L),
        StudioKind.Snack to listOf(25L, 30L, 40L, 50L),
    )
    private val bonuses = mapOf(
        StudioKind.Weapon to listOf(10, 15, 20, 25),
        StudioKind.HeroGear to listOf(5, 8, 10, 12),
        StudioKind.PetGear to listOf(5, 10, 15, 20),
        StudioKind.Toy to listOf(20, 20, 25, 30),
        StudioKind.Snack to listOf(25, 30, 35, 40),
    )

    /** Null for a villain, who isn't bought. */
    fun price(kind: StudioKind, step: Int = FIRST_STEP): Long? = prices[kind]?.get(step)

    /** In percent. Null where the list has no bonus. */
    fun bonus(kind: StudioKind, step: Int = FIRST_STEP): Int? = bonuses[kind]?.get(step)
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

/** What gear and weapons help with: only what the app counts. */
enum class GearHelp(internal val key: String, internal val label: String) {
    Hits("damage_boost", "AR Boss Damage"), Coins("coin_boost", "Habit Coins"), Xp("xp_boost", "Quest XP")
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
    /** A painted villain's four pictures, [picture] being the first. */
    val looks: List<String> = emptyList(),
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

/** Well, worried, dizzy and clean. */
internal const val VILLAIN_LOOKS = 4

/** A villain with some of its looks drawn, kept on this device until it is given or thrown away. */
data class VillainDraft(val idea: String, val looks: List<String>)

/** What beating a villain can pay, as in the web's Studio. */
val VILLAIN_COINS = 20L..120L

interface StudioRepository {
    /**
     * Asks the family's own server to paint [idea], and only then. It gets the words and what kind of
     * thing it is, never a photo or a name. When it isn't made, the ready-made picture stays.
     */
    suspend fun paint(kind: StudioKind, idea: String): Painting

    /**
     * Asks the family's own server to name [idea] and tell about it. Null when it can't, and then the
     * app makes do with the idea's own words.
     */
    suspend fun words(kind: StudioKind, idea: String): ThingWords?

    /**
     * A villain's looks are kept as they are drawn. Painting the same idea goes on where it stopped, and draws
     * only what is missing.
     */
    val villainDraft: Flow<VillainDraft?>

    suspend fun dropVillainDraft()

    /**
     * Asks the family's own server to make a toy of a kid's [drawing], a small JPEG. The caller has made sure that it is a
     * drawing, and that nothing of the camera's data is left in it. [idea] may be empty.
     */
    suspend fun paintDrawing(kind: StudioKind, idea: String, drawing: ByteArray): Painting

    /** A picture of a drawing, made small. It goes only to the family's own folder, when the thing is given. */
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
