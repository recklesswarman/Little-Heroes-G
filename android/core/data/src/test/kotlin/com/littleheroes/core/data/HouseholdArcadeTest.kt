package com.littleheroes.core.data

import com.google.firebase.functions.FirebaseFunctionsException.Code
import com.littleheroes.core.contract.LearningLevel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.LocalTime

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class HouseholdArcadeTest {
    private val hero = "$HOME/heroes/hero_1"
    private val round = BigRound("starlight_runner", "r1", score = 260, level = LearningLevel.Hard, cleared = false)

    private fun TestScope.juniperPlays(vararg juniper: Pair<String, Any?>, answer: suspend (Call) -> Any?): Setup {
        val documents = FakeDocuments().apply { put(hero, "name" to "Juniper", "activePetId" to 4L, *juniper) }
        return Setup(this, documents, device = FakeDevice().apply { kidId = "hero_1" }).apply {
            server.answer = answer
            services.kid
            runCurrent()
        }
    }

    private fun paid(vararg delta: Pair<String, Long>): suspend (Call) -> Any? =
        { mapOf("alreadyDone" to false, "txnDoc" to mapOf("delta" to mapOf(*delta))) }

    private val Setup.arcade get() = services.kid.arcade
    private val Setup.sent get() = server.calls.filter { it.action == "recordActivity" }.map { it.args }
    private val Setup.juniper get() = documents.saved.value.getValue(hero)

    @Test
    fun `a big game asks for what the web asks for`() {
        assertEquals(Earned(coins = 5, sparks = 5), askedForBigGame(0))
        assertEquals(Earned(coins = 9, sparks = 7), askedForBigGame(249))
        assertEquals(Earned(coins = 15, sparks = 10), askedForBigGame(5000))
    }

    @Test
    fun `a big game is paid and its score is kept once`() = runTest {
        val setup = juniperPlays(
            "arcadeHighScores" to mapOf("starlight_runner" to listOf(300L, 200L, 100L), "maze_explorer" to listOf(90L)),
            answer = paid("HABIT_TOKENS" to 10, "PET_SPARKS" to 7, "PET_XP" to 14),
        )
        assertEquals(Earned(coins = 10, sparks = 7, petXp = 14), setup.arcade.finishBigGame(round))
        val sent = setup.sent.single()
        assertEquals(listOf("arcade", "starlight_runner", "arc_r1", "4"), listOf("activityType", "activityId", "cycleId", "petId").map { sent[it] })
        assertEquals(listOf(10L, 7L), listOf("requestedTokens", "requestedSparks").map { (sent[it] as Number).toLong() })
        runCurrent()

        setup.arcade.finishBigGame(round)
        runCurrent()
        assertEquals("the same ID, so the server pays once", 1, setup.sent.map { it["cycleId"] }.distinct().size)
        assertEquals(mapOf("starlight_runner" to listOf(300, 260, 200), "maze_explorer" to listOf(90L)), setup.juniper["arcadeHighScores"])
        assertEquals(1, (setup.juniper["arcadeSessionHistory"] as List<*>).size)
        assertEquals(listOf(300, 260, 200), setup.arcade.kid.first().bestScores["starlight_runner"])
    }

    @Test
    fun `without a connection the round waits on the tablet and the score is kept`() = runTest {
        val setup = juniperPlays { throw refusal(Code.UNAVAILABLE, "offline") }
        assertEquals(Earned(onItsWay = true), setup.arcade.finishBigGame(round))
        runCurrent()
        assertEquals(listOf(260), setup.arcade.kid.first().bestScores["starlight_runner"])
        assertEquals(1, setup.services.kid.activities.unsent.first().size)
    }

    @Test
    fun `the web learns that a lock ended the round`() = runTest {
        val setup = juniperPlays(answer = paid("HABIT_TOKENS" to 10))
        setup.arcade.finishBigGame(round.copy(stoppedByLock = true))
        runCurrent()
        setup.arcade.finishBigGame(round.copy(roundId = "r9"))
        runCurrent()
        val history = (setup.juniper["arcadeSessionHistory"] as List<*>).map { it.asFields()!!["stoppedByLock"] }
        assertEquals(listOf(null, true), history)
    }

    @Test
    fun `when today's coins are gone a round pays nothing`() = runTest {
        val setup = juniperPlays { mapOf("alreadyDone" to true, "alreadyPaidToday" to true) }
        assertEquals(Earned(), setup.arcade.finishQuickGame("memory_match", "r2", 25, 25))
    }

    @Test
    fun `a quick game pays coins, and the pet trains`() = runTest {
        val setup = juniperPlays { call ->
            if (call.args["activityType"] == "dance_party") paid("HABIT_TOKENS" to 25)(call) else paid("PET_XP" to 25)(call)
        }
        assertEquals(Earned(coins = 25, petXp = 25), setup.arcade.finishQuickGame("memory_match", "r2", 25, 25))
        val (coins, training) = setup.sent
        assertEquals(listOf("memory_match", "quick_r2"), listOf(coins["activityId"], coins["cycleId"]))
        assertEquals(listOf("4", "ptrain_r2"), listOf(training["activityId"], training["cycleId"]))
    }

    @Test
    fun `a tired pet doesn't take the coins back`() = runTest {
        val setup = juniperPlays { call ->
            if (call.args["activityType"] == "pet_training") throw refusal(Code.FAILED_PRECONDITION, "daily cap reached for pet_training (20/day)")
            paid("HABIT_TOKENS" to 30)(call)
        }
        assertEquals(Earned(coins = 30), setup.arcade.finishQuickGame("disco_challenge", "r3", 30, 30))
    }

    @Test
    fun `a dance pays now, its points wait for a parent, and the pet cheers up`() = runTest {
        val needs = mapOf("hunger" to 10L, "hygiene" to 20L, "joy" to 30L, "energy" to 40L)
        val setup = juniperPlays(
            "petStatsMap" to mapOf("4" to mapOf("strength" to 3L)),
            "petSanctuary" to mapOf("petNeedsMap" to mapOf("4" to needs, "1" to needs), "unhatchedEggs" to listOf("egg")),
            answer = paid("HABIT_TOKENS" to 40, "HERO_XP" to 60, "PET_SPARKS" to 10, "PET_XP" to 20),
        )
        val earned = setup.arcade.finishDance("morning_wake_up", "Morning Wake-Up Shakeout", "r4")
        assertEquals(Earned(coins = 40, sparks = 10, petXp = 20, heroXp = 60, pointsWaiting = 10), earned)
        assertEquals("Morning Wake-Up Shakeout", setup.sent.single()["title"])
        runCurrent()
        val after = needs + mapOf("joy" to 55L, "energy" to 60L)
        val sanctuary = setup.juniper["petSanctuary"].asFields()!!
        assertEquals(mapOf("4" to after, "1" to needs), sanctuary["petNeedsMap"])
        assertEquals(listOf("egg"), sanctuary["unhatchedEggs"])
        assertEquals(mapOf("4" to after + ("strength" to 3L)), setup.juniper["petStatsMap"])
    }

    @Test
    fun `the first care of a pet also saves what the web expects`() = runTest {
        val setup = juniperPlays(answer = paid("HABIT_TOKENS" to 40))
        setup.arcade.finishDance("morning_wake_up", "x", "r4")
        runCurrent()
        assertTrue(setup.juniper["petSanctuary"].asFields()!!.keys.containsAll(newSanctuary.keys))
    }

    @Test
    fun `a dance that still waits for a parent pays nothing, and says so`() = runTest {
        var message = "activity already pending approval: morning_wake_up"
        val arcade = juniperPlays { throw refusal(Code.FAILED_PRECONDITION, message) }.arcade
        assertTrue(arcade.finishDance("morning_wake_up", "x", "r5").waitsForParent)
        message = "daily cap reached for movement_routine (5/day)"
        assertEquals(Earned(), arcade.finishDance("morning_wake_up", "x", "r6"))
        message = "wallet is archived"
        assertEquals(Reason.Refused, reasonOf { arcade.finishDance("morning_wake_up", "x", "r7") })
    }

    @Test
    fun `level and scores come from the kid's profile`() = runTest {
        val setup = juniperPlays("gameDifficulty" to "hard", "arcadeHighScores" to mapOf("germ_busters" to listOf(50L, 20L), "x" to "y")) { null }
        assertEquals(ArcadeKid(LearningLevel.Hard, mapOf("germ_busters" to listOf(50, 20))), setup.arcade.kid.first())
    }

    @Test
    fun `play time says when bedtime ends`() = runTest {
        val setup = juniperPlays { null }
        setup.documents.put("$HOME/wallets/hero_1", "balances" to emptyMap<String, Any>())
        setup.documents.put("$HOME/ledger_config/household", "bedtime" to mapOf("enabled" to true, "start" to "12:00", "end" to "14:30"))
        assertEquals(LocalTime.of(14, 30), setup.services.kid.playTime.playTime.first().bedtimeEnds)
    }
}
