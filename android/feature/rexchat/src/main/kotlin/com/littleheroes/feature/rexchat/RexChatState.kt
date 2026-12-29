package com.littleheroes.feature.rexchat

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.littleheroes.core.contract.RexPhrase
import com.littleheroes.core.contract.RexRules
import com.littleheroes.core.data.Quest
import com.littleheroes.core.data.QuestState
import com.littleheroes.core.data.RexAction
import com.littleheroes.core.data.RexAnswer
import com.littleheroes.core.data.RexPageTarget
import com.littleheroes.core.data.RexTurn
import com.littleheroes.core.data.Treat
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.KidServices
import com.littleheroes.core.data.KidShopRepository
import com.littleheroes.core.design.ReadAloud
import com.littleheroes.core.voice.Ears
import com.littleheroes.core.voice.Heard
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import java.util.UUID

internal sealed interface RexCard {
    data object Questions : RexCard
    data object OtherTopic : RexCard
    data object ChoresLeft : RexCard
    data class ChoreSent(val title: String, val points: Long) : RexCard
    data class RewardEnough(val treat: Treat, val pointsHave: Long, val tryId: String, val asking: Boolean = false) : RexCard
    data class RewardShort(val treat: Treat, val pointsHave: Long) : RexCard
    data class OpenPage(val target: RexPageTarget) : RexCard
    data object Week : RexCard
    data object None : RexCard
}

internal sealed interface RexStep {
    data class Ready(val card: RexCard = RexCard.Questions) : RexStep
    data object Listening : RexStep
    data object Type : RexStep
    data object AskMic : RexStep
    data object MicOff : RexStep
    data object Offline : RexStep
}

@Stable
internal class RexChatState(
    private val kidId: String,
    private val kidName: String,
    private val kidServices: KidServices,
    private val kidShop: KidShopRepository,
    private val ears: Ears,
    private val voice: ReadAloud,
    private val coroutineScope: CoroutineScope,
    greeting: String,
) {
    var step by mutableStateOf<RexStep>(RexStep.Ready(RexCard.Questions))
        private set
    var bubbleText by mutableStateOf(greeting)
        private set
    var kidMessage by mutableStateOf<String?>(null)
        private set
    var thinking by mutableStateOf(false)
        private set
    var typedText by mutableStateOf("")
    var lastFailedMessage by mutableStateOf<String?>(null)
        private set

    private val history = mutableListOf<RexTurn>()
    private var sendJob: Job? = null
    private var cheerIndex = 0

    fun hearAgain() {
        voice.speak(bubbleText)
    }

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
        step = RexStep.Ready(RexCard.Questions)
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
                        step = RexStep.Ready(RexCard.Questions)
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
            step = RexStep.Ready(RexCard.Questions)
        }
    }

    fun showChoresLeft(question: String, reply: String) {
        kidMessage = question
        bubbleText = reply
        voice.speak(reply)
        step = RexStep.Ready(RexCard.ChoresLeft)
    }

    fun showWeek(question: String, reply: String) {
        kidMessage = question
        bubbleText = reply
        voice.speak(reply)
        step = RexStep.Ready(RexCard.Week)
    }

    fun finishChore(quest: Quest, sentBubble: String) {
        if (quest.isBrushing || !quest.canFinish) return
        coroutineScope.launch {
            try {
                kidServices.quests.finish(quest)
                bubbleText = sentBubble
                voice.speak(sentBubble)
                step = RexStep.Ready(RexCard.ChoreSent(quest.title, quest.goldPoints))
            } catch (_: HeroException) {
                // Already waiting or offline; keep current state.
            }
        }
    }

    fun showReward(treat: Treat, pointsHave: Long, enoughBubble: String, shortBubble: String) {
        if (pointsHave >= treat.costPoints) {
            bubbleText = enoughBubble
            voice.speak(enoughBubble)
            step = RexStep.Ready(RexCard.RewardEnough(treat, pointsHave, UUID.randomUUID().toString()))
        } else {
            bubbleText = shortBubble
            voice.speak(shortBubble)
            step = RexStep.Ready(RexCard.RewardShort(treat, pointsHave))
        }
    }

    fun confirmAskReward(card: RexCard.RewardEnough, askedBubble: String) {
        if (card.asking) return
        step = RexStep.Ready(card.copy(asking = true))
        coroutineScope.launch {
            try {
                kidShop.ask(kidId, card.treat, card.tryId)
                bubbleText = askedBubble
                voice.speak(askedBubble)
                step = RexStep.Ready(RexCard.Questions)
            } catch (_: HeroException) {
                step = RexStep.Ready(card.copy(asking = false))
            }
        }
    }

    fun send(rawMessage: String) {
        val text = rawMessage.trim()
        if (text.isEmpty() || thinking) return
        typedText = ""
        kidMessage = text
        lastFailedMessage = text
        thinking = true
        val snapshotKid = kidId
        sendJob?.cancel()
        sendJob = coroutineScope.launch {
            val answer = kidServices.rexTalk.say(snapshotKid, text, history.toList())
            if (snapshotKid != kidId) return@launch
            thinking = false
            when (answer) {
                is RexAnswer.Reply -> {
                    lastFailedMessage = null
                    history += RexTurn(isKid = true, text = text)
                    history += RexTurn(isKid = false, text = answer.text)
                    bubbleText = answer.text
                    voice.speak(answer.text)
                    step = RexStep.Ready(cardFor(answer.actions))
                }
                is RexAnswer.OtherTopic -> {
                    lastFailedMessage = null
                    bubbleText = answer.text
                    voice.speak(answer.text)
                    step = RexStep.Ready(RexCard.OtherTopic)
                }
                is RexAnswer.Closed -> {
                    lastFailedMessage = null
                    bubbleText = answer.text
                    voice.speak(answer.text)
                    step = RexStep.Ready(RexCard.Questions)
                }
                RexAnswer.Offline -> {
                    step = RexStep.Offline
                }
            }
        }
    }

    fun retry() {
        val msg = lastFailedMessage
        if (msg != null) send(msg) else step = RexStep.Ready(RexCard.Questions)
    }

    fun dispose() {
        sendJob?.cancel()
        ears.stop(forget = true)
    }

    private suspend fun cardFor(actions: List<RexAction>): RexCard {
        val sent = actions.filterIsInstance<RexAction.ChoreSent>().firstOrNull()
        if (sent != null) {
            val pts = kidServices.quests.today.first().find { it.id == sent.choreId }?.goldPoints ?: 0L
            return RexCard.ChoreSent(sent.title, pts)
        }
        val reward = actions.filterIsInstance<RexAction.AskReward>().firstOrNull()
        if (reward != null) {
            val shop = kidShop.shop(kidId).first()
            val treat = shop.treats.find { it.id == reward.rewardId }
            if (treat != null) {
                val have = shop.points
                return if (have >= treat.costPoints) {
                    RexCard.RewardEnough(treat, have, UUID.randomUUID().toString())
                } else {
                    RexCard.RewardShort(treat, have)
                }
            }
        }
        val nav = actions.filterIsInstance<RexAction.OpenPage>().firstOrNull()
        if (nav != null) return RexCard.OpenPage(nav.target)
        return RexCard.None
    }
}
