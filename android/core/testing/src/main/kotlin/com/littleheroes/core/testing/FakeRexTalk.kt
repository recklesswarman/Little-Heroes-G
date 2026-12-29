package com.littleheroes.core.testing

import com.littleheroes.core.contract.RexRules
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.QuestState
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.RexAnswer
import com.littleheroes.core.data.RexCard
import com.littleheroes.core.data.RexDoor
import com.littleheroes.core.data.RexFacts
import com.littleheroes.core.data.RexQuestion
import com.littleheroes.core.data.RexTalk
import com.littleheroes.core.data.RexTalkRepository
import com.littleheroes.core.data.RexWeek
import com.littleheroes.core.data.Treat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update

/** Rex with made-up answers. Set [answer] to try another one. */
class FakeRexTalk(private val kid: FakeKidServices, private val record: (String) -> Unit) : RexTalkRepository {
    override val door = MutableStateFlow(RexDoor.Open)
    override val cheers = MutableStateFlow(RexRules.startPhrases)
    val treats = MutableStateFlow(
        listOf(
            Treat("movie", "Movie night", "You pick the film.", 60, "movie"),
            Treat("pizza", "Pizza night", "With the toppings you like.", 200, "card_giftcard"),
        ),
    )
    val week = MutableStateFlow(RexWeek(chores = 14, daysInARow = 5, reading = 4, workouts = 2))
    override val facts = combine(kid.quests.today, treats, kid.wallet, week) { quests, treats, wallet, week -> RexFacts(quests, treats, wallet.goldPointsToSpend, week) }

    var answer: suspend (message: String, question: RexQuestion?) -> RexAnswer = { _, question ->
        when (question) {
            RexQuestion.Left -> RexAnswer.Said("Four to go, Juniper! Want to set the table first?", RexCard.Quests)
            RexQuestion.Finished -> RexAnswer.Said("Yay! Which one did you finish?", RexCard.Quests)
            RexQuestion.Reward -> RexAnswer.Said("You have 140 points. Which one do you want?", RexCard.Rewards)
            RexQuestion.Week -> RexAnswer.Said("You did 14 chores and read 4 times this week. That's a 5-day streak!", RexCard.Week)
            null -> RexAnswer.Said("Rawr! That sounds like fun.", null)
        }
    }

    override fun talk() = object : RexTalk {
        override suspend fun say(message: String, question: RexQuestion?): RexAnswer {
            record("say $message")
            if (!kid.online.value) throw HeroException(Reason.Offline)
            return answer(message, question)
        }
    }

    var finishError: HeroException? = null

    override suspend fun finish(questId: String): Boolean {
        finishError?.let { throw it }
        val quest = kid.quests.today.first().find { it.id == questId && (it.state == QuestState.ToDo || it.state == QuestState.TryAgain) } ?: return false
        kid.quests.finish(quest)
        return true
    }

    var askError: HeroException? = null

    override suspend fun ask(treat: Treat, tryId: String) {
        record("ask for ${treat.id}")
        askError?.let { throw it }
        treats.update { all -> all.map { if (it.id == treat.id) it.copy(isWaiting = true) else it } }
    }
}
