package com.littleheroes.feature.quests

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.KidMessage
import com.littleheroes.core.data.KidServices
import com.littleheroes.core.data.Quest
import com.littleheroes.core.data.QuestNews
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.Recorded
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** What just happened, in one line at the top. */
internal sealed interface Moment {
    data class Finished(val quest: Quest, val coins: Long, val newLevel: Int?) : Moment
    data class OnItsWay(val quest: Quest) : Moment
    data class AlreadyDone(val quest: Quest) : Moment
    data object DidNotWork : Moment
    data object AnswerNeedsInternet : Moment
}

internal class QuestsViewModel(private val kid: KidServices) : ViewModel() {
    val quests = kid.quests.today
    val news = kid.quests.news
    val messages = kid.quests.messages
    val brushingDays = kid.quests.brushingDays

    /** Tapped, and the list doesn't show it yet. */
    var finishing by mutableStateOf(emptySet<String>())
        private set
    var moment by mutableStateOf<Moment?>(null)
        private set

    /** Shown at once. The server's copy follows. */
    var answers by mutableStateOf(emptyMap<String, String>())
        private set

    fun finish(quest: Quest) {
        if (quest.id in finishing || !quest.canFinish) return
        finishing = finishing + quest.id
        viewModelScope.launch {
            try {
                val done = kid.quests.finish(quest)
                moment = when {
                    done !is Recorded.Saved -> Moment.OnItsWay(quest)
                    done.alreadyPaid -> Moment.AlreadyDone(quest)
                    else -> Moment.Finished(quest, done.coins, done.newLevel)
                }
                // The button stays put until the list has caught up, or a kid would tap it again.
                withTimeoutOrNull(CATCH_UP_MS) { quests.first { all -> all.none { it.id == quest.id && it.state == quest.state } } }
            } catch (_: HeroException) {
                moment = Moment.DidNotWork
            } finally {
                finishing = finishing - quest.id
            }
        }
    }

    fun answer(message: KidMessage, reply: String) {
        if (message.reply != null || message.id in answers) return
        answers = answers + (message.id to reply)
        viewModelScope.launch {
            try {
                kid.quests.answer(message, reply)
            } catch (e: HeroException) {
                answers = answers - message.id
                moment = if (e.reason == Reason.Offline) Moment.AnswerNeedsInternet else Moment.DidNotWork
            }
        }
    }

    fun seen(news: QuestNews) = kid.quests.seen(news)

    fun closeMoment() {
        moment = null
    }

    private companion object {
        const val CATCH_UP_MS = 5_000L
    }
}
