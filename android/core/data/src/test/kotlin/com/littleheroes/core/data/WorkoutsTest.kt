package com.littleheroes.core.data

import com.google.firebase.functions.FirebaseFunctionsException.Code
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.Duration
import java.time.ZoneId

/** START is 1 PM in New York, the household's default time zone. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class WorkoutsTest {
    private val moves = listOf("trex_run", "diplodocus")
    private val here = START.atZone(ZoneId.systemDefault()).toLocalDate()

    private fun TestScope.setup(vararg juniper: Pair<String, Any?>, server: FakeServer = FakeServer()) = Setup(
        this,
        FakeDocuments().apply {
            put("$HOME/heroes/hero_1", "id" to "hero_1", "name" to "Juniper", "activePetId" to 2L, *juniper)
            put("$HOME/wallets/hero_1", "balances" to mapOf("HABIT_TOKENS" to 85L))
            put("$HOME/ledger_config/household", "timeZone" to "America/New_York")
        },
        server,
        FakeDevice().apply { kidId = "hero_1" },
    )

    private fun Setup.hero() = documents.saved.value.getValue("$HOME/heroes/hero_1")

    @Test
    fun `a paid move pays again tomorrow, at the family's midnight`() = runTest {
        val setup = setup("gameDifficulty" to "easy")
        val today = START.atZone(ZoneId.of("America/New_York")).toLocalDate()
        setup.documents.put("$HOME/ledger_transactions/act_hero_1_dino_workout_trex_run_$today", "type" to "EARN")
        val seen = mutableListOf<WorkoutDay>()
        setup.services.kid.workouts.today(moves).onEach { seen += it }.launchIn(backgroundScope)
        runCurrent()
        assertEquals(WorkoutDay(setOf("trex_run"), 0, "easy"), seen.last())
        advanceTimeBy(Duration.ofHours(11).plusMinutes(1).toMillis())
        assertEquals(emptySet<String>(), seen.last().done)
    }

    @Test
    fun `a move that is still on this tablet counts as done`() = runTest {
        val server = FakeServer().apply { answer = { throw refusal(Code.UNAVAILABLE, "UNAVAILABLE") } }
        val kid = setup(server = server).services.kid
        runCurrent()
        assertEquals(Recorded.Waiting, kid.activities.record(Activity.play(DINO_WORKOUT, "diplodocus", "The Diplodocus", coins = 50)))
        assertEquals(setOf("diplodocus"), kid.workouts.today(moves).first { it.done.isNotEmpty() }.done)
    }

    @Test
    fun `days in a row go on, start over, and count once a day`() = runTest {
        fun saved(days: Long, last: String) = "workoutStreakData" to mapOf("currentStreak" to days, "lastDate" to last, "stamps" to List(7) { it == 2 })
        val setup = setup(saved(3, here.minusDays(1).toString()))
        val workouts = setup.services.kid.workouts
        assertEquals(3, workouts.today(moves).first().daysInARow)
        repeat(2) {
            workouts.moved()
            runCurrent()
        }
        assertEquals(4, workouts.today(moves).first().daysInARow)
        val after = setup.hero()["workoutStreakData"].asFields()!!
        assertEquals(here.toString(), after["lastDate"])
        assertEquals(List(7) { it == 2 || it == here.dayOfWeek.value % 7 }, after["stamps"])

        val old = setup(saved(9, here.minusDays(2).toString()))
        assertEquals(0, old.services.kid.workouts.today(moves).first().daysInARow)
        old.services.kid.workouts.moved()
        runCurrent()
        assertEquals(1, old.services.kid.workouts.today(moves).first().daysInARow)
    }

    @Test
    fun `the pet is happy and a little tired, and nothing else of it changes`() = runTest {
        val setup = setup(
            "petSanctuary" to mapOf(
                "unhatchedEggs" to listOf("egg"),
                "petNeedsMap" to mapOf("2" to mapOf("hunger" to 40L, "hygiene" to 50L, "joy" to 60L, "energy" to 25L), "3" to mapOf("joy" to 1L)),
            ),
            "petStatsMap" to mapOf("2" to mapOf("mood" to "calm", "joy" to 60L)),
        )
        setup.services.kid.workouts.moved()
        runCurrent()
        val sanctuary = setup.hero()["petSanctuary"].asFields()!!
        val needs = mapOf("hunger" to 40L, "hygiene" to 50L, "joy" to 100L, "energy" to 20L)
        assertEquals(listOf("egg"), sanctuary["unhatchedEggs"])
        assertEquals(mapOf("2" to needs, "3" to mapOf("joy" to 1L)), sanctuary["petNeedsMap"])
        assertEquals(mapOf("2" to mapOf("mood" to "calm") + needs), setup.hero()["petStatsMap"])
    }
}
