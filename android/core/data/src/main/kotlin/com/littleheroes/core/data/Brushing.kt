package com.littleheroes.core.data

import com.littleheroes.core.contract.BrushingRules
import com.littleheroes.core.contract.LearningLevel
import kotlinx.coroutines.flow.Flow

/** The activity type of a brushing battle. */
internal const val TOOTHBRUSH_BATTLE = "toothbrush_battle"

/** Which of the day's two brushes a battle is. Each pays once a day. [chore] is its canonical task ID. */
enum class Brush(val chore: String) { Morning(BrushingRules.MORNING), Bedtime(BrushingRules.BEDTIME) }

/** Someone who can brush along. */
data class BrushingKid(val id: String, val name: String, val level: LearningLevel)

data class BrushingVillain(
    val id: String,
    val name: String,
    /** Which of the drawn villains plays this one. */
    val index: Int,
    /** A parent made this one, so it has a name of its own. */
    val isOwn: Boolean = false,
    /** How long a battle with it lasts, if a parent picked that for this villain. */
    val seconds: Int? = null,
    /** The picture a parent gave this one, shown where villains are picked. */
    val picture: String? = null,
    /** A parent's four pictures for the battle: well, worried, dizzy and clean. Empty, and a drawn one stands in. */
    val looks: List<String> = emptyList(),
)

data class BrushingSetup(
    val kid: BrushingKid,
    val others: List<BrushingKid>,
    val villains: List<BrushingVillain>,
    val seconds: Int = 120,
    val songs: SongSettings = SongSettings(),
    /** How easily the camera sees brushing: `low`, `medium` or `high`. */
    val sensitivity: String = "medium",
    /** Seconds that things from the shop add to the Minty Shield. */
    val shieldBonus: Int = 0,
    /** How much harder the kid's weapon hits, in percent. It pays nothing extra. */
    val hitBonus: Int = 0,
    /** The picture of the kid's weapon, drawn by the warriors. Null for the toothbrush they hold anyway. */
    val weapon: String? = null,
    /** What that weapon is called. */
    val weaponName: String? = null,
    /** The battle music from the shop that the kid chose, one of [com.littleheroes.core.contract.BattleTunes]. */
    val tune: String? = null,
    /** A parent asked for it today, and the kid hasn't done it yet. */
    val floss: Boolean = false,
    /** A parent asked for it today. */
    val rinse: Boolean = false,
    val hasRinsed: Boolean = false,
)

/** What a kid did in a battle that was won. */
data class BrushingWin(
    val villain: BrushingVillain,
    val brush: Brush,
    val seconds: Int,
    val isGolden: Boolean,
    /** How often the star was hit all the way. */
    val stars: Int = 0,
    val brokeArmor: Boolean = false,
    val shields: Int = 0,
    val quickBlast: Boolean = false,
    /** Quarters of the battle without a stop, 0 to 4. */
    val cleanQuarters: Int = 4,
    /** The other kid who brushed along and wins the same. */
    val mateId: String? = null,
)

data class BrushingReward(
    val kidName: String,
    val pay: Pay,
    val coins: Long = 0,
    val xp: Long = 0,
    val sparks: Long = 0,
    /** These wait for a parent's yes. */
    val goldPoints: Long = 0,
    /** Part of [coins]. */
    val goldenCoins: Long = 0,
    val newLevel: Int? = null,
    /** On top of [coins]. */
    val levelCoins: Long = 0,
    /** Days of brushing in a row, or null when this brush didn't count. */
    val daysInARow: Int? = null,
    /** Bonus coins for that many days, part of [coins]. */
    val streakCoins: Long = 0,
    /** The next number of days that pays a bonus, and how much. */
    val nextStreak: Pair<Int, Long>? = null,
    val trophy: String,
    val isNewTrophy: Boolean,
    val badges: List<String> = emptyList(),
) {
    enum class Pay {
        Paid,

        /** Safe on this tablet and sent later. The amounts aren't known yet. */
        Waiting,

        /** This brush was already paid today. */
        AlreadyPaid,

        /** The same brush of an earlier day still waits for a parent, and the server takes one at a time. */
        WaitsForParent,
        Failed,
    }
}

/** The brushing battle of the kid who is playing. */
interface BrushingRepository {
    val setup: Flow<BrushingSetup>

    /**
     * Which brush this is: the quest's own when it came from one, or else by the time of day.
     * [isBedtime] is true on the way to a bedtime story.
     */
    fun brushFor(questId: String?, isBedtime: Boolean = false): Brush

    /** True when this brush still pays and today's villain is the golden one. */
    suspend fun isGolden(brush: Brush): Boolean

    /** Every villain comes once before one comes back. Counts as met right away. */
    suspend fun nextVillain(): BrushingVillain

    /** Saves a battle that was won, for the kid and then for [BrushingWin.mateId]. Goes on when the screen is closed. */
    suspend fun won(win: BrushingWin): List<BrushingReward>

    fun flossed()
    fun rinsed()
}
