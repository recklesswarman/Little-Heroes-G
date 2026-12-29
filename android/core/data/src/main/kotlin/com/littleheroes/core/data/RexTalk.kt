package com.littleheroes.core.data

import com.littleheroes.core.contract.RexPhrase
import com.littleheroes.core.contract.RexVoice
import kotlinx.coroutines.flow.Flow

/** Why Rex can't chat right now. */
enum class RexClosedReason {
    /** A parent turned Rex off. */
    Resting,

    /** Rex's bedtime until 6 AM. */
    Asleep,

    /** The kid used all their chats for today. */
    OutOfTalks,
}

/** Whether Rex is open for a chat, plus his voice and cheers. */
data class RexStatus(
    val closed: RexClosedReason? = null,
    val wakeHour: Int = 6,
    val voice: RexVoice = RexVoice.Puck,
    val phrases: List<RexPhrase> = emptyList(),
)

/** Real numbers for "How is my week?". */
data class RexWeek(
    val choresDone: Int = 0,
    val streak: Int = 0,
    val readingSessions: Int = 0,
    val workouts: Int = 0,
)

/** One turn in the current conversation (never saved to disk). */
data class RexTurn(val isKid: Boolean, val text: String)

/** Kid pages Rex may offer to open. A tap opens it, never by itself. */
enum class RexPageTarget { Quests, Map, Pets, Shop, Stories, Brushing }

/** An action Rex suggested from the server, never auto-navigated or auto-paid. */
sealed interface RexAction {
    /** A non-brushing chore was sent for parent approval (idempotent). */
    data class ChoreSent(val choreId: String, val title: String) : RexAction

    /** Rex offers to ask a parent for a reward; only "Yes, ask!" sends it. */
    data class AskReward(val rewardId: String, val title: String) : RexAction

    /** Rex suggests opening a kid page; only a tap opens it. */
    data class OpenPage(val target: RexPageTarget) : RexAction
}

/** Rex's answer to a kid's message. */
sealed interface RexAnswer {
    data class Reply(val text: String, val actions: List<RexAction> = emptyList()) : RexAnswer
    data class OtherTopic(val text: String) : RexAnswer
    data class Closed(val reason: RexClosedReason, val text: String) : RexAnswer
    data object Offline : RexAnswer
}

/** Talking with Rex for the kid who is playing. */
interface RexTalk {
    fun status(kidId: String): Flow<RexStatus>
    fun week(kidId: String): Flow<RexWeek>
    suspend fun say(kidId: String, message: String, history: List<RexTurn> = emptyList()): RexAnswer
}
