package com.littleheroes.core.testing

import com.littleheroes.core.contract.KidWords
import com.littleheroes.core.contract.RexRules
import com.littleheroes.core.data.RexAnswer
import com.littleheroes.core.data.RexClosedReason
import com.littleheroes.core.data.RexStatus
import com.littleheroes.core.data.RexTalk
import com.littleheroes.core.data.RexTurn
import com.littleheroes.core.data.RexWeek
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow

class FakeRexTalk(
    private val kid: FakeKidServices,
    private val record: (String) -> Unit,
) : RexTalk {
    val statusState = MutableStateFlow(RexStatus(phrases = RexRules.startPhrases))
    val weekState = MutableStateFlow(RexWeek(choresDone = 14, streak = 5, readingSessions = 4, workouts = 2))
    var blockedTopics: List<String> = emptyList()
    var nextAnswer: ((String) -> RexAnswer)? = null
    val sentMessages = mutableListOf<String>()

    override fun status(kidId: String): Flow<RexStatus> = statusState
    override fun week(kidId: String): Flow<RexWeek> = weekState

    override suspend fun say(kidId: String, message: String, history: List<RexTurn>): RexAnswer {
        record("rexTalk $kidId $message")
        if (KidWords.outgoingProblem(message, blockedTopics) != null) {
            return RexAnswer.OtherTopic(KidWords.safeLine("Rex", "Juniper", 1))
        }
        statusState.value.closed?.let { reason ->
            val text = when (reason) {
                RexClosedReason.Resting -> "Shhh! I'm resting. Ask a grown-up to wake me up!"
                RexClosedReason.Asleep -> "Yawn! I'm asleep. See you in the morning!"
                RexClosedReason.OutOfTalks -> "We had so much fun talking today! Let's talk again tomorrow."
            }
            return RexAnswer.Closed(reason, text)
        }
        if (!kid.online.value) return RexAnswer.Offline
        sentMessages += message
        nextAnswer?.let { return it(message) }
        return RexAnswer.Reply("You are doing great! Let's keep going!")
    }
}
