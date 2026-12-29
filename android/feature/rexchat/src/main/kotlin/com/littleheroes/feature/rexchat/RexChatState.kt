package com.littleheroes.feature.rexchat

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.littleheroes.core.contract.RexPhrase
import com.littleheroes.core.contract.RexRules
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.Quest
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.RexAnswer
import com.littleheroes.core.data.RexCard as DataRexCard
import com.littleheroes.core.data.RexDoor
import com.littleheroes.core.data.RexPage
import com.littleheroes.core.data.RexQuestion
import com.littleheroes.core.data.RexTalkRepository
import com.littleheroes.core.data.Treat
import com.littleheroes.core.design.ReadAloud
import com.littleheroes.core.voice.Ears
import com.littleheroes.core.voice.Heard
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import java.util.UUID

internal sealed interface UiRexCard {
    data object Questions : UiRexCard
    data object OtherTopic : UiRexCard
    data object ChoresLeft : UiRexCard
    data class ChoreSent(val title: String, val points: Long) : UiRexCard
    data object Rewards : UiRexCard
    data class RewardEnough(val treat: Treat, val pointsHave: Long, val tryId: String, val asking: Boolean = false) : UiRexCard
    data class RewardShort(val treat: Treat, val pointsHave: Long) : UiRexCard
    data class OpenPage(val page: RexPage) : UiRexCard
    data object Week : UiRexCard
    data object None : UiRexCard
}

internal sealed interface RexStep {
    data class Ready(val card: UiRexCard = UiRexCard.Questions) : RexStep
    data object Listening : RexStep
    data object Type : RexStep
    data object AskMic : RexStep
    data object MicOff : RexStep
    data object Offline : RexStep
}

@Stable
internal class RexChatState(
    private val kidName: String,
    private val rex: RexTalkRepository,
    private val ears: Ears,
    private val voice: ReadAloud,
    private val coroutineScope: CoroutineScope,
    greeting: String,
    private val otherTopicBubble: String,
) {
    var step by mutableStateOf<RexStep>(RexStep.Ready(UiRexCard.Questions))
        private set
    var bubbleText by mutableStateOf(greeting)
        private set
    var kidMessage by mutableStateOf<String?>(null)
        private set
    var thinking by mutableStateOf(false)
        private set
    var typedText by mutableStateOf("")
    var closedOverride by mutableStateOf<RexDoor?>(null)
        private set
    var lastFailedMessage by mutableStateOf<String?>(null)
        private set
    private var lastFailedQuestion: RexQuestion? = null

    private val talk = rex.talk()
    private var sendJob: Job? = null
    private var cheerIndex = 0
    private var disposed = false

    fun hearCheer(phrases: List<RexPhrase>, defaultCheer: String) {
        val text = if (phrases.isNotEmpty()) {
            val phrase = phrases[cheerIndex % phrases.size]
            cheerIndex++
            RexRules.spoken(phrase.text, kidName)
        } else {
            defaultCheer
        }
        bubbleText = text
        voice.speak(text)
    }

    fun openQuestions() {
        kidMessage = null
        step = RexStep.Ready(UiRexCard.Questions)
    }

    fun openType(bubble: String) {
        bubbleText = bubble
        kidMessage = null
        step = RexStep.Type
    }

    fun startTalk(askMicBubble: String, micOffBubble: String) {
        when {
            !ears.canListen -> {
                bubbleText = micOffBubble
                step = RexStep.MicOff
            }
            !ears.isAllowed -> {
                bubbleText = askMicBubble
                step = RexStep.AskMic
            }
            else -> beginListening()
        }
    }

    fun onPermissionResult(granted: Boolean, micOffBubble: String) {
        if (granted && ears.canListen) {
            beginListening()
        } else {
            bubbleText = micOffBubble
            step = RexStep.MicOff
        }
    }

    private fun beginListening() {
        step = RexStep.Listening
        ears.listen { heard ->
            if (step != RexStep.Listening) return@listen
            when (heard) {
                is Heard.Words -> {
                    val spoken = heard.text.trim()
                    if (spoken.isEmpty()) {
                        step = RexStep.Ready(UiRexCard.Questions)
                    } else {
                        send(spoken)
                    }
                }
                Heard.NotAllowed, Heard.CantListen -> {
                    step = RexStep.MicOff
                }
            }
        }
    }

    fun stopListening() {
        ears.stop(forget = false)
        if (step == RexStep.Listening) {
            step = RexStep.Ready(UiRexCard.Questions)
        }
    }

    fun askReadyQuestion(question: RexQuestion, message: String) {
        send(message, question)
    }

    fun finishChore(quest: Quest, sentBubble: String) {
        if (quest.isBrushing || !quest.canFinish) return
        coroutineScope.launch {
            try {
                if (rex.finish(quest.id)) {
                    bubbleText = sentBubble
                    voice.speak(sentBubble)
                    step = RexStep.Ready(UiRexCard.ChoreSent(quest.title, quest.goldPoints))
                }
            } catch (_: HeroException) {
                // Already waiting, offline, or another kid took the tablet.
            }
        }
    }

    fun selectReward(treat: Treat, pointsHave: Long, enoughBubble: String, shortBubble: String) {
        if (pointsHave >= treat.costPoints) {
            bubbleText = enoughBubble
            voice.speak(enoughBubble)
            step = RexStep.Ready(UiRexCard.RewardEnough(treat, pointsHave, UUID.randomUUID().toString()))
        } else {
            bubbleText = shortBubble
            voice.speak(shortBubble)
            step = RexStep.Ready(UiRexCard.RewardShort(treat, pointsHave))
        }
    }

    fun confirmAskReward(card: UiRexCard.RewardEnough, askedBubble: String) {
        if (card.asking) return
        step = RexStep.Ready(card.copy(asking = true))
        coroutineScope.launch {
            try {
                rex.ask(card.treat, card.tryId)
                bubbleText = askedBubble
                voice.speak(askedBubble)
                step = RexStep.Ready(UiRexCard.Questions)
            } catch (_: HeroException) {
                step = RexStep.Ready(card.copy(asking = false))
            }
        }
    }

    fun send(rawMessage: String, question: RexQuestion? = null) {
        val text = rawMessage.trim()
        if (text.isEmpty() || thinking) return
        typedText = ""
        kidMessage = text
        lastFailedMessage = text
        lastFailedQuestion = question
        thinking = true
        sendJob?.cancel()
        sendJob = coroutineScope.launch {
            val answer = try {
                talk.say(text, question)
            } catch (e: HeroException) {
                if (disposed) return@launch
                thinking = false
                if (e.reason != Reason.NotAllowed) {
                    step = RexStep.Offline
                }
                return@launch
            }
            if (disposed) return@launch
            thinking = false
            lastFailedMessage = null
            lastFailedQuestion = null
            when (answer) {
                is RexAnswer.Said -> {
                    bubbleText = answer.words
                    voice.speak(answer.words)
                    step = RexStep.Ready(mapCard(answer.card))
                }
                RexAnswer.OtherTopic -> {
                    bubbleText = otherTopicBubble
                    voice.speak(otherTopicBubble)
                    step = RexStep.Ready(UiRexCard.OtherTopic)
                }
                is RexAnswer.Closed -> {
                    closedOverride = answer.door
                }
            }
        }
    }

    fun retry() {
        val msg = lastFailedMessage
        if (msg != null) send(msg, lastFailedQuestion) else step = RexStep.Ready(UiRexCard.Questions)
    }

    fun dispose() {
        disposed = true
        sendJob?.cancel()
        ears.stop(forget = true)
    }

    private suspend fun mapCard(card: DataRexCard?): UiRexCard = when (card) {
        DataRexCard.Quests -> UiRexCard.ChoresLeft
        DataRexCard.Week -> UiRexCard.Week
        DataRexCard.Rewards -> UiRexCard.Rewards
        is DataRexCard.Reward -> {
            val facts = rex.facts.first()
            val treat = facts.treats.find { it.id == card.id }
            if (treat != null) {
                if (facts.points >= treat.costPoints) {
                    UiRexCard.RewardEnough(treat, facts.points, UUID.randomUUID().toString())
                } else {
                    UiRexCard.RewardShort(treat, facts.points)
                }
            } else {
                UiRexCard.Rewards
            }
        }
        is DataRexCard.Sent -> {
            val quest = rex.facts.first().quests.find { it.id == card.questId }
            if (quest != null) UiRexCard.ChoreSent(quest.title, quest.goldPoints) else UiRexCard.ChoresLeft
        }
        is DataRexCard.Page -> UiRexCard.OpenPage(card.page)
        null -> UiRexCard.None
    }
}
