package com.littleheroes.core.data

import kotlinx.coroutines.flow.flowOf
import java.time.Instant
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import java.time.LocalTime

/*
 * What kids' screens may use. The rules at the top of Repositories.kt hold here too.
 * An area that needs more adds its own interface in its own file, and one line to [KidServices].
 */

/** Who is playing on this tablet. Kids switch without a PIN. */
sealed interface Player {
    data object Loading : Player

    /** Nobody was picked yet, or that kid is no longer in the household. [kids] can be empty. */
    data class Nobody(val kids: List<KidProfile>) : Player
    data class Playing(val kid: KidProfile) : Player
}

data class KidProfile(
    val id: String,
    val name: String,
    val avatarUrl: String? = null,
    /** The pet that comes along, and gets the pet's share of a reward. */
    val activePetId: String? = null,
)

interface PlayerRepository {
    /** In the household's own order. */
    val kids: Flow<List<KidProfile>>

    /** Remembered between starts. An only kid is picked without asking. */
    val player: StateFlow<Player>
    fun choose(kidId: String)

    /** Back to the question who is playing. */
    fun chooseAgain()
}

/** What the server says the kid who is playing owns. A reward that is still on its way isn't in here. */
data class KidWallet(
    val goldPoints: Long,
    /** Part of [goldPoints] set aside for rewards that wait for a parent. */
    val heldGoldPoints: Long,
    val coins: Long,
    val xp: Long,
    val pets: Map<String, PetProgress> = emptyMap(),
    /** Chores a parent sent back for another try, by canonical task ID (`LedgerIds.canonicalTaskId`). */
    val needsRedo: Set<String> = emptySet(),
) {
    val goldPointsToSpend: Long get() = (goldPoints - heldGoldPoints).coerceAtLeast(0)
}

data class PetProgress(val sparks: Long, val xp: Long)

/** Why games are closed. Stories, quests, brushing, dance and Dino Workout stay open. */
enum class PlayLock { Paused, DailyLimit, NoMinutesLeft, Bedtime }

data class PlayTime(
    val minutesLeft: Int,
    /** Null while games are open. */
    val lock: PlayLock?,
    /** The parent's own words for a closed game, if they wrote any. */
    val lockMessage: String? = null,
    /** Coins that games can still pay today, shared by all of them. At 0 a kid can play on for fun. */
    val gameCoinsLeft: Long,
    /** Bedtime alone, whatever minutes are left. */
    val isBedtime: Boolean = lock == PlayLock.Bedtime,
    /** When games wake up again, while it is bedtime. */
    val bedtimeEnds: LocalTime? = null,
)

interface PlayTimeRepository {
    /** Keeps up with the clock, so a game closes when bedtime starts. */
    val playTime: Flow<PlayTime>

    /** Counts minutes spent in a game. Without a connection they are counted later. */
    fun played(minutes: Int)
}

data class PetBonus(val coins: Int, val xp: Int) {
    companion object {
        val None = PetBonus(0, 0)
    }
}

/** Something a kid finished. Make one with the functions below, so its ID matches the web's. */
data class Activity(
    val type: String,
    val id: String,
    val title: String,
    /** Null: the chore's own rule decides, see [ActivityRepository.record]. */
    val cycleId: String? = null,
    val taskId: String? = null,
    /** What a game won. The server pays up to its own limit and ignores this for everything else. */
    val coins: Long? = null,
    val xp: Long? = null,
    val sparks: Long? = null,
    val petXp: Long? = null,
    val photo: PhotoProof? = null,
    /** What a parent's yes will bring, for the log that the web's reports read. The server knows by itself. */
    val goldPoints: Long = 0,
    /** What the pet adds, in percent. The server pays it up to its own limit. */
    val petBonus: PetBonus = PetBonus.None,
) {
    companion object {
        fun habit(id: String, title: String, photo: PhotoProof? = null, goldPoints: Long = 0) =
            Activity("habit", id, title, taskId = id, photo = photo, goldPoints = goldPoints)

        fun chore(id: String, title: String, photo: PhotoProof? = null, goldPoints: Long = 0) =
            Activity("task", id, title, taskId = id, photo = photo, goldPoints = goldPoints)

        /**
         * A finished game, quiz or exercise. The types and the most each can pay are in
         * shared/ledger/playRewards.js: `dance_party`, `arcade`, `world_map`, `dino_workout`, `bonus_xp`.
         * Give [roundId] when the same round could be sent twice.
         */
        fun play(
            type: String,
            id: String,
            title: String,
            coins: Long = 0,
            xp: Long = 0,
            sparks: Long = 0,
            petXp: Long = 0,
            roundId: String? = null,
        ) = Activity(type, id, title, cycleId = roundId, coins = coins, xp = xp, sparks = sparks, petXp = petXp)
    }
}

sealed interface Recorded {
    /** The server has it. */
    data class Saved(
        val coins: Long = 0,
        val xp: Long = 0,
        val sparks: Long = 0,
        val petXp: Long = 0,
        /** The new hero level, when this was enough for one. */
        val newLevel: Int? = null,
        /** The part of [coins] that is for the new level. */
        val levelCoins: Long = 0,
        /** It was already paid today, or the day's limit is reached, so nothing was added. */
        val alreadyPaid: Boolean = false,
    ) : Recorded

    /** Safe on this tablet, and sent as soon as there is a connection. Show it as waiting, not as paid. */
    data object Waiting : Recorded
}

/** An activity that is still on this tablet. */
data class UnsentActivity(
    val key: String,
    val kidId: String,
    val type: String,
    val id: String,
    val title: String,
    /** True when the server can't take it any more, such as after three days. A parent sees those. */
    val failed: Boolean = false,
    /** The chore this counts as, such as a brushing battle's morning or bedtime brush. */
    val taskId: String? = null,
    val doneAt: Instant? = null,
)

/** Something a kid did that isn't counted until a grown-up answers. */
data class MissedNote(val kidId: String, val title: String, val doneAt: Instant?)

/** The one way anything a kid did reaches the server. */
interface ActivityRepository {
    /** Of every kid on this tablet, oldest first. */
    val unsent: Flow<List<UnsentActivity>>

    /** Refused and not answered yet, the longest ago first. */
    val missed: Flow<List<MissedNote>> get() = flowOf(emptyList())

    /**
     * Saves [activity] on the tablet first and then sends it, so closing the app loses nothing and
     * sending twice never pays twice. Habits count once a day; other chores can be done again once a
     * parent has answered. Throws only when the server says no.
     */
    suspend fun record(activity: Activity): Recorded

    /** A parent has seen a failed one. */
    fun dismiss(key: String)

    /** Sends what waits, for when the app is closed. False when something has to be tried again later. */
    suspend fun sendWaiting(): Boolean
}

/** Everything kids' screens share. */
interface KidServices {
    val players: PlayerRepository

    /** Of the kid who is playing. */
    val wallet: Flow<KidWallet>
    val playTime: PlayTimeRepository
    val activities: ActivityRepository
    val workouts: WorkoutRepository
    val brushing: BrushingRepository
    val quests: QuestRepository
    val arcade: ArcadeRepository
    val learning: LearningRepository
    val spelling: SpellingPractice
    val island: IslandRepository
    val profile: ProfileRepository
    val online: StateFlow<Boolean>
    val pictureBooks: PictureBooksRepository
    val storybook: StorybookRepository
    val storyMaker: StoryMakerRepository
    val words: WordHelpRepository
    val rex: RexTalkRepository
    val parentTalk: ParentTalkRepository
}
