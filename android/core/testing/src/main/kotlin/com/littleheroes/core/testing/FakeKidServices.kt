package com.littleheroes.core.testing

import com.littleheroes.core.data.Activity
import com.littleheroes.core.data.ActivityRepository
import com.littleheroes.core.data.KidProfile
import com.littleheroes.core.data.KidServices
import com.littleheroes.core.data.KidWallet
import com.littleheroes.core.data.PetProgress
import com.littleheroes.core.data.PlayTime
import com.littleheroes.core.data.PlayTimeRepository
import com.littleheroes.core.data.Player
import com.littleheroes.core.data.PlayerRepository
import com.littleheroes.core.data.Recorded
import com.littleheroes.core.data.UnsentActivity
import com.littleheroes.core.data.WorkoutDay
import com.littleheroes.core.data.WorkoutRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update

/** The kids' side of the made-up family. Change any of its flows to try another situation. */
class FakeKidServices(private val record: (String) -> Unit) : KidServices {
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

    override val arcade = FakeArcade(this, record)

    override val online = MutableStateFlow(true)
}
