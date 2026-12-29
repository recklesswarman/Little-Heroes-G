package com.littleheroes.feature.quests

import kotlinx.coroutines.flow.combine
import com.littleheroes.core.data.Player
import android.graphics.Bitmap
import androidx.annotation.StringRes
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.camera.fitted
import com.littleheroes.core.camera.toJpeg
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.KidMessage
import com.littleheroes.core.data.KidServices
import com.littleheroes.core.data.Quest
import com.littleheroes.core.data.QuestNews
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.Recorded
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.io.IOException

/** What just happened, in one line at the top. */
internal sealed interface Moment {
    data class Finished(val quest: Quest, val coins: Long, val newLevel: Int?) : Moment
    data class OnItsWay(val quest: Quest) : Moment
    data class AlreadyDone(val quest: Quest) : Moment
    data object DidNotWork : Moment
    data object AnswerNeedsInternet : Moment
}

/** Why the photo page can't go on. */
internal enum class PhotoProblem(@param:StringRes val words: Int) {
    NotTaken(R.string.photo_not_taken),
    NotSent(R.string.photo_not_sent),
}

internal class QuestsViewModel(private val kid: KidServices) : ViewModel() {
    val quests = kid.quests.today
    val extra = kid.quests.extra
    val news = kid.quests.news

    /** The Extra quests tab instead of Today. */
    var isExtraOpen by mutableStateOf(false)
        private set
    var isAsking by mutableStateOf(false)
        private set

    fun openTab(extra: Boolean) {
        isExtraOpen = extra
    }

    fun askForExtra() {
        if (isAsking) return
        isAsking = true
        viewModelScope.launch {
            try {
                kid.quests.askForExtra()
            } catch (_: HeroException) {
                moment = Moment.DidNotWork
            } finally {
                isAsking = false
            }
        }
    }
    val messages = kid.quests.messages

    /** What the kid who is playing did and isn't counted yet. */
    val missed = combine(kid.activities.missed, kid.players.player) { all, player ->
        val id = (player as? Player.Playing)?.kid?.id
        all.filter { it.kidId == id }
    }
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
                done(quest, kid.quests.finish(quest))
            } catch (_: HeroException) {
                moment = Moment.DidNotWork
            } finally {
                finishing = finishing - quest.id
            }
        }
    }

    private suspend fun done(quest: Quest, done: Recorded) {
        moment = when {
            done !is Recorded.Saved -> Moment.OnItsWay(quest)
            done.alreadyPaid -> Moment.AlreadyDone(quest)
            else -> Moment.Finished(quest, done.coins, done.newLevel)
        }
        // The button stays put until the list has caught up, or a kid would tap it again.
        withTimeoutOrNull(CATCH_UP_MS) { (if (quest.isExtra) extra else quests).first { all -> all.none { it.id == quest.id && it.state == quest.state } } }
    }

    // The photo page

    /** The quest whose photo page is open. */
    var photoOf by mutableStateOf<String?>(null)
        private set

    /** Only in memory. It is never saved on the tablet. */
    var photo by mutableStateOf<Bitmap?>(null)
        private set
    var photoProblem by mutableStateOf<PhotoProblem?>(null)
        private set
    var isTaking by mutableStateOf(false)
        private set
    var isSending by mutableStateOf(false)
        private set
    private var taking: Job? = null

    fun openPhoto(quest: Quest) {
        dropPhoto()
        photoOf = quest.id
    }

    fun closePhoto() {
        dropPhoto()
        photoOf = null
    }

    fun dropPhoto() {
        taking?.cancel()
        photo = null
        photoProblem = null
    }

    fun photoFrom(source: suspend () -> Bitmap) {
        if (isTaking) return
        isTaking = true
        photoProblem = null
        taking = viewModelScope.launch {
            try {
                photo = source().fitted()
            } catch (_: IOException) {
                photoProblem = PhotoProblem.NotTaken
            } finally {
                isTaking = false
            }
        }
    }

    fun sendPhoto(quest: Quest) {
        val image = photo ?: return
        if (isSending || quest.id in finishing) return
        isSending = true
        finishing = finishing + quest.id
        photoProblem = null
        viewModelScope.launch {
            try {
                val result = kid.quests.finishWithPhoto(quest, image.toJpeg())
                isSending = false
                closePhoto()
                done(quest, result)
            } catch (_: HeroException) {
                photoProblem = PhotoProblem.NotSent
            } finally {
                isSending = false
                finishing = finishing - quest.id
            }
        }
    }

    fun finishWithoutPhoto(quest: Quest) {
        closePhoto()
        finish(quest)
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
