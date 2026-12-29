package com.littleheroes.core.data

import com.littleheroes.core.contract.RexPhrase
import kotlinx.coroutines.flow.Flow

/** Whether Rex talks now, by the parent's rules for Rex. */
enum class RexDoor {
    Open,

    /** Past the bedtime for Rex, which isn't the bedtime for games. */
    Asleep,

    /** A parent turned talking off. */
    Resting,

    /** Today's talks are used up. */
    AllUsed,
}

/** What Rex and a kid talk about, from the family's own records and never from Rex's words. */
data class RexFacts(
    val quests: List<Quest>,
    val treats: List<Treat>,
    /** What the kid can spend. */
    val points: Long,
    val week: RexWeek,
)

data class RexWeek(val chores: Int = 0, val daysInARow: Int = 0, val reading: Int = 0, val workouts: Int = 0)

/** The questions that are ready to tap. */
enum class RexQuestion { Left, Finished, Reward, Week }

/** The kid pages that Rex can offer to open. */
enum class RexPage { Quests, Shop, Pets, Map, Bedtime, Books, Brushing, Workout }

/** What stands beside Rex's words. */
sealed interface RexCard {
    /** The quests that are left. */
    data object Quests : RexCard
    data object Week : RexCard

    /** Every reward, to pick one. */
    data object Rewards : RexCard

    /** One reward to ask for, or to save up for. Nothing was asked yet. */
    data class Reward(val id: String) : RexCard

    /** This quest is with the parent now. */
    data class Sent(val questId: String) : RexCard

    /** Nothing opens until the kid taps. */
    data class Page(val page: RexPage) : RexCard
}

sealed interface RexAnswer {
    data class Said(val words: String, val card: RexCard?) : RexAnswer

    /** The family doesn't want this topic, or the answer wasn't for kids. */
    data object OtherTopic : RexAnswer
    data class Closed(val door: RexDoor) : RexAnswer
}

/** One conversation with one kid. It is kept nowhere: forget it when the page closes. */
interface RexTalk {
    /**
     * [question] when the kid tapped a ready one. Throws a [HeroException]: [Reason.Offline] without a connection
     * or when nobody answers, and [Reason.NotAllowed] when another kid plays by now, whose account nothing reaches.
     */
    suspend fun say(message: String, question: RexQuestion? = null): RexAnswer
}

/** Rex on the kids' side. What a parent chooses for him is in [RexRepository]. */
interface RexTalkRepository {
    /** Keeps up with the clock. */
    val door: Flow<RexDoor>

    /** What Rex says without a connection. */
    val cheers: Flow<List<RexPhrase>>
    val facts: Flow<RexFacts>

    fun talk(): RexTalk

    /** Sends the quest to the parent, once. False when it already is there, or can only be done in its game. */
    suspend fun finish(questId: String): Boolean

    /** Only after the kid said yes. The same [tryId] never asks twice. */
    suspend fun ask(treat: Treat, tryId: String)
}
