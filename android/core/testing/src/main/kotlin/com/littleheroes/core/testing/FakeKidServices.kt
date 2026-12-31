package com.littleheroes.core.testing

import com.littleheroes.core.contract.DayPart
import com.littleheroes.core.data.Activity
import com.littleheroes.core.data.ActivityRepository
import com.littleheroes.core.data.MissedNote
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.KidMessage
import com.littleheroes.core.data.ParentTalkRepository
import com.littleheroes.core.data.VOICE_REPLY
import com.littleheroes.core.data.KidProfile
import com.littleheroes.core.data.KidServices
import com.littleheroes.core.data.KidSpelling
import com.littleheroes.core.data.KidWallet
import com.littleheroes.core.data.PetProgress
import com.littleheroes.core.data.MapStop
import com.littleheroes.core.data.PlayTime
import com.littleheroes.core.data.PlayTimeRepository
import com.littleheroes.core.data.Player
import com.littleheroes.core.data.PlayerRepository
import com.littleheroes.core.data.Quest
import com.littleheroes.core.data.QuestNews
import com.littleheroes.core.data.QuestRepository
import com.littleheroes.core.data.QuestState
import com.littleheroes.core.data.Recorded
import com.littleheroes.core.data.UnsentActivity
import com.littleheroes.core.data.WorkoutDay
import com.littleheroes.core.data.WorkoutRepository
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import java.time.Instant

/** The kids' side of the made-up family. Change any of its flows to try another situation. */
class FakeKidServices(private val record: (String) -> Unit, spellingLists: Flow<Map<String, KidSpelling>>) : KidServices {
    val juniper = KidProfile("hero_1", "Juniper", activePetId = "1")
    val otis = KidProfile("hero_2", "Otis", activePetId = "3")

    override val players = Players()

    inner class Players : PlayerRepository {
        override val kids = MutableStateFlow(listOf(juniper, otis))
        override val player = MutableStateFlow<Player>(Player.Playing(juniper))
        override fun choose(kidId: String) {
            record("choose $kidId")
            player.value = Player.Playing(kids.value.first { it.id == kidId })
        }
        override fun chooseAgain() {
            record("chooseAgain")
            player.value = Player.Nobody(kids.value)
        }
    }

    override val wallet = MutableStateFlow(
        KidWallet(goldPoints = 140, heldGoldPoints = 0, coins = 85, xp = 1200, pets = mapOf("1" to PetProgress(sparks = 120, xp = 2300))),
    )

    override val parentTalk = Talk()

    inner class Talk : ParentTalkRepository {
        override suspend fun say(audio: ByteArray, clientId: String, answerTo: KidMessage?) {
            record("say ${audio.size} ${answerTo?.id}")
            if (answerTo != null) quests.messages.update { all -> all.map { if (it.id == answerTo.id) it.copy(reply = VOICE_REPLY) else it } }
        }
        override suspend fun write(text: String, clientId: String) = record("write $text")
        override suspend fun recording(message: KidMessage): ByteArray {
            record("recording ${message.id}")
            return byteArrayOf(1, 2, 3)
        }
    }

    override val playTime = Time()

    inner class Time : PlayTimeRepository {
        override val playTime = MutableStateFlow(PlayTime(minutesLeft = 40, lock = null, gameCoinsLeft = 50))
        override fun played(minutes: Int) {
            record("played $minutes")
            playTime.update { it.copy(minutesLeft = (it.minutesLeft - minutes).coerceAtLeast(0)) }
        }
    }

    override val activities = Activities()

    inner class Activities : ActivityRepository {
        override val unsent = MutableStateFlow(emptyList<UnsentActivity>())
        override val missed = MutableStateFlow(emptyList<MissedNote>())

        /** What the server will say to the next ones. Offline they wait, whatever this is. */
        var answer: Recorded = Recorded.Saved(coins = 5, xp = 10)

        override suspend fun record(activity: Activity): Recorded {
            this@FakeKidServices.record("record ${activity.type} ${activity.id}")
            val kid = (players.player.value as Player.Playing).kid
            if (!online.value) {
                unsent.update { it + UnsentActivity("key_${it.size}", kid.id, activity.type, activity.id, activity.title) }
                return Recorded.Waiting
            }
            (answer as? Recorded.Saved)?.let { paid -> wallet.update { it.copy(coins = it.coins + paid.coins, xp = it.xp + paid.xp) } }
            return answer
        }

        override suspend fun sendWaiting(): Boolean {
            if (online.value) unsent.value = emptyList()
            return online.value
        }

        override fun dismiss(key: String) {
            record("dismiss $key")
            unsent.update { all -> all.filterNot { it.key == key } }
        }
    }

    override val workouts = Workouts()

    inner class Workouts : WorkoutRepository {
        val today = MutableStateFlow(WorkoutDay(daysInARow = 3, level = "medium"))
        override fun today(moves: List<String>) = today
        override suspend fun moved() {
            record("moved")
            today.update { it.copy(daysInARow = it.daysInARow + 1) }
        }
    }

    override val brushing = FakeBrushing(this, record)
    override val spelling = FakeSpellingPractice(this, spellingLists, record)

    override val quests = Quests()
    override val rex = FakeRexTalk(this, record)

    inner class Quests : QuestRepository {
        override val today = MutableStateFlow(
            listOf(
                quest("bedtime_brush", "Brush teeth", 10, isBrushing = true),
                quest("make_bed", "Make the bed", 10, QuestState.Waiting),
                quest("set_table", "Set the table", 15),
                quest("feed_dog", "Feed the dog", 10),
                quest("clean_toys", "Tidy the playroom", 20),
                quest("read_story", "Read a story", 15, isHabit = true),
            ),
        )
        override val news = MutableStateFlow(emptyList<QuestNews>())
        override val messages = MutableStateFlow(listOf(KidMessage("m1", "hero_1", "Great job today!", false, Instant.parse("2026-12-25T17:00:00Z"))))
        override val brushingDays = MutableStateFlow(5)

        /** Two stops in each part of the day but the evening and bedtime, in the list's order. */
        private val parts = mapOf("make_bed" to DayPart.Morning, "bedtime_brush" to DayPart.Morning, "set_table" to DayPart.Evening, "read_story" to DayPart.Bedtime)
        override val stops = today.map { all ->
            all.map { MapStop(it, parts[it.id] ?: DayPart.Afternoon, isBedtimeStory = it.id == "read_story") }.sortedBy { it.part }
        }

        override val extra = MutableStateFlow(emptyList<Quest>())

        override suspend fun askForExtra() {
            record("askForExtra")
            extra.value = listOf(
                quest("water", "Hydration checkpoint", 10), quest("move", "Big hero wiggle", 10), quest("kindness", "Kindness helper", 10),
            ).map { it.copy(isExtra = true) }
        }

        fun quest(id: String, title: String, points: Long, state: QuestState = QuestState.ToDo, isHabit: Boolean = false, isBrushing: Boolean = false) =
            Quest(id, title, "$title, please.", isHabit, points, 5, isBrushing, state)

        override fun seen(news: QuestNews) {
            record("seen ${news.id}")
            this.news.update { it - news }
        }

        override suspend fun answer(message: KidMessage, reply: String) {
            record("answer ${message.id} $reply")
            messages.update { all -> all.map { if (it.id == message.id) it.copy(reply = reply) else it } }
        }

        override suspend fun finish(quest: Quest): Recorded {
            val done = activities.record(if (quest.isHabit) Activity.habit(quest.id, quest.title) else Activity.chore(quest.id, quest.title))
            val state = if (done == Recorded.Waiting) QuestState.Sending else QuestState.Waiting
            (if (quest.isExtra) extra else today).update { all -> all.map { if (it.id == quest.id) it.copy(state = state) else it } }
            return done
        }

        /** Set to try a photo that can't be sent. */
        var photoError: HeroException? = null

        override suspend fun finishWithPhoto(quest: Quest, jpeg: ByteArray): Recorded {
            photoError?.let { throw it }
            record("photo of ${quest.id}")
            return finish(quest)
        }
    }
    override val arcade = FakeArcade(this, record)
    override val learning = FakeLearning(this, record)
    override val island = FakeIsland(this, record)
    override val profile = FakeProfile(this, record)

    override val online = MutableStateFlow(true)
    override val pictureBooks = FakePictureBooks(record)
    override val storybook = FakeStorybook(activities, record)
    override val storyMaker = FakeStoryMaker(online, record)
    override val words = FakeWordHelp(record)
}
