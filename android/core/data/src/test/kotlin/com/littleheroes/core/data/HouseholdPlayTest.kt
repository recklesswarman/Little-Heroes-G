package com.littleheroes.core.data

import com.google.firebase.functions.FirebaseFunctionsException.Code
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId

@RunWith(RobolectricTestRunner::class)
class HouseholdPlayTest {
    private val round = BigRound("starlight_runner", "r1", score = 260, level = GameLevel.Hard, cleared = false)

    /** 1 PM in New York on 25 December. */
    private val afternoon = START

    private fun paid(vararg delta: Pair<String, Int>, requestId: String? = null): suspend (Call) -> Any? = {
        mapOf(
            "alreadyDone" to false,
            "txnDoc" to mapOf("delta" to mapOf(*delta), "refs" to mapOf("activityId" to "x") + (requestId?.let { mapOf("requestId" to it) } ?: emptyMap())),
        )
    }

    @Test
    fun `a big game asks for what the web asks for`() {
        assertEquals(Earned(coins = 5, sparks = 5), askedForBigGame(0))
        assertEquals(Earned(coins = 9, sparks = 7), askedForBigGame(249))
        assertEquals(Earned(coins = 15, sparks = 10), askedForBigGame(5000))
    }

    @Test
    fun `a big game is paid once per round and its score is kept`() = runTest {
        val setup = Setup(this)
        setup.documents.put("$HOME/heroes/hero_1", "name" to "Juniper", "arcadeHighScores" to mapOf("starlight_runner" to listOf(300L, 200L, 100L), "maze_explorer" to listOf(90L)))
        setup.server.answer = paid("HABIT_TOKENS" to 10, "PET_SPARKS" to 7, "PET_XP" to 14)
        assertEquals(Earned(coins = 10, sparks = 7, petXp = 14), setup.services.play.finishBigGame("hero_1", "4", round))

        val sent = setup.server.last("recordActivity").args
        assertEquals("arcade", sent["activityType"])
        assertEquals("starlight_runner", sent["activityId"])
        assertEquals("arc_r1", sent["cycleId"])
        assertEquals(10, sent["requestedTokens"])
        assertEquals(7, sent["requestedSparks"])
        assertEquals("4", sent["petId"])

        setup.services.play.finishBigGame("hero_1", "4", round)
        val hero = setup.documents.saved.value.getValue("$HOME/heroes/hero_1")
        assertEquals(mapOf("starlight_runner" to listOf(300, 260, 200), "maze_explorer" to listOf(90L)), hero["arcadeHighScores"])
        assertEquals(1, (hero["arcadeSessionHistory"] as List<*>).size)
        assertEquals("Juniper", hero["name"])
    }

    @Test
    fun `after a lost answer the saved payment says what arrived`() = runTest {
        val setup = Setup(this)
        setup.documents.put("$HOME/heroes/hero_1")
        setup.documents.put("$HOME/ledger_transactions/act_hero_1_arcade_starlight_runner_arc_r1", "delta" to mapOf("HABIT_TOKENS" to 10L))
        setup.server.answer = { mapOf("alreadyDone" to true, "txnId" to "act_x") }
        assertEquals(Earned(coins = 10), setup.services.play.finishBigGame("hero_1", null, round))
    }

    @Test
    fun `when today's coins are gone a round pays nothing`() = runTest {
        val setup = Setup(this)
        setup.server.answer = { mapOf("alreadyDone" to true, "alreadyPaidToday" to true) }
        assertEquals(Earned(), setup.services.play.finishQuickGame("hero_1", null, "memory_match", "r2", 25, 25))
    }

    @Test
    fun `a quick game pays coins, and the pet trains`() = runTest {
        val setup = Setup(this)
        setup.server.answer = { call ->
            if (call.args["activityType"] == "dance_party") paid("HABIT_TOKENS" to 25)(call) else paid("PET_XP" to 25)(call)
        }
        assertEquals(Earned(coins = 25, petXp = 25), setup.services.play.finishQuickGame("hero_1", "4", "memory_match", "r2", 25, 25))
        val (coins, training) = setup.server.calls.filter { it.action == "recordActivity" }.map { it.args }
        assertEquals("quick_r2", coins["cycleId"])
        assertEquals(25, coins["requestedTokens"])
        assertEquals("ptrain_r2", training["cycleId"])
        assertEquals(25, training["requestedPetXp"])
    }

    @Test
    fun `a tired pet doesn't take the coins back`() = runTest {
        val setup = Setup(this)
        setup.server.answer = { call ->
            if (call.args["activityType"] == "pet_training") throw refusal(Code.FAILED_PRECONDITION, "daily cap reached for pet_training (20/day)")
            paid("HABIT_TOKENS" to 30)(call)
        }
        assertEquals(Earned(coins = 30), setup.services.play.finishQuickGame("hero_1", "4", "disco_challenge", "r3", 30, 30))
    }

    @Test
    fun `a dance pays now and its points wait for a parent`() = runTest {
        val setup = Setup(this)
        setup.documents.put("$HOME/heroes/hero_1", "name" to "Juniper", "petStatsMap" to mapOf("4" to mapOf("strength" to 3L)))
        setup.server.answer = paid("HABIT_TOKENS" to 40, "HERO_XP" to 60, "PET_SPARKS" to 10, "PET_XP" to 20, requestId = "req_1")
        val earned = setup.services.play.finishDance("hero_1", "4", "morning_wake_up", "Morning Wake-Up Shakeout", "r4")
        assertEquals(Earned(coins = 40, sparks = 10, petXp = 20, heroXp = 60, pointsWaiting = 10), earned)
        assertEquals("Morning Wake-Up Shakeout", setup.server.last("recordActivity").args["title"])
        val hero = setup.documents.saved.value.getValue("$HOME/heroes/hero_1")
        assertEquals(100L, savedNeeds(hero["petSanctuary"], "4").happy.toLong())
        val stats = hero["petStatsMap"].asFields()!!["4"].asFields()!!
        assertEquals(3L, stats["strength"])
        assertEquals(100L, stats["joy"])
    }

    @Test
    fun `a dance that still waits for a parent pays nothing, and says so`() = runTest {
        val setup = Setup(this)
        var message = "activity already pending approval: morning_wake_up"
        setup.server.answer = { throw refusal(Code.FAILED_PRECONDITION, message) }
        val play = setup.services.play
        assertTrue(play.finishDance("hero_1", "4", "morning_wake_up", "x", "r5").waitsForParent)
        message = "daily cap reached for movement_routine (5/day)"
        assertEquals(Earned(), play.finishDance("hero_1", "4", "morning_wake_up", "x", "r6"))
        message = "wallet is archived"
        assertEquals(Reason.Refused, reasonOf { play.finishDance("hero_1", "4", "morning_wake_up", "x", "r7") })
    }

    @Test
    fun `without a connection the round can be sent again`() = runTest {
        val setup = Setup(this)
        setup.server.answer = { throw refusal(Code.UNAVAILABLE, "offline") }
        assertEquals(Reason.Offline, reasonOf { setup.services.play.finishBigGame("hero_1", null, round) })
    }

    @Test
    fun `a minute of play counts up and uses a saved minute`() = runTest {
        val setup = Setup(this)
        val hero = "$HOME/heroes/hero_1"
        setup.documents.put(hero, "screenTimeUsedToday" to 12L, "screenTimeUsageDate" to "Fri Dec 25 2026", "screenTimeMinutes" to 30L, "profileFieldStamps" to mapOf("readingLevel" to 5L))
        setup.services.play.usePlayMinute("hero_1")
        val saved = setup.documents.saved.value.getValue(hero)
        assertEquals(13L, saved["screenTimeUsedToday"])
        assertEquals(29L, saved["screenTimeMinutes"])
        assertEquals(setOf("readingLevel", "screenTimeUsedToday", "screenTimeUsageDate"), saved["profileFieldStamps"].asFields()!!.keys)
    }

    @Test
    fun `the first minute of a new day starts at one`() = runTest {
        val setup = Setup(this)
        val hero = "$HOME/heroes/hero_1"
        setup.documents.put(hero, "screenTimeUsedToday" to 60L, "screenTimeUsageDate" to "Thu Dec 24 2026", "screenTimeMinutes" to 0L)
        setup.services.play.usePlayMinute("hero_1")
        val saved = setup.documents.saved.value.getValue(hero)
        assertEquals(1L, saved["screenTimeUsedToday"])
        assertEquals("Fri Dec 25 2026", saved["screenTimeUsageDate"])
        assertEquals(0L, saved["screenTimeMinutes"])
    }

    @Test
    fun `status comes from the kid's profile, wallet and household`() = runTest {
        val setup = Setup(this)
        setup.documents.put(
            "$HOME/heroes/hero_1",
            "activePetId" to 4L, "gameDifficulty" to "hard", "dailyMaxScreenTime" to 45L, "screenTimeUsedToday" to 5L,
            "screenTimeUsageDate" to "Fri Dec 25 2026", "screenTimeMinutes" to 90L,
            "screenTimeLockMessage" to "Rex says: Great job today! Time to play outside or get cozy for bedtime! 🦖🌙",
            "arcadeHighScores" to mapOf("germ_busters" to listOf(50L, 20L)),
        )
        setup.documents.put("$HOME/wallets/hero_1", "activityCounts" to mapOf("game_coins" to mapOf("day" to "2026-12-25", "tokens" to 35L)))
        setup.documents.put("$HOME/ledger_config/household", "timeZone" to "America/Los_Angeles", "bedtime" to mapOf("enabled" to true, "start" to "20:00", "end" to "06:30"))
        val status = setup.services.play.status("hero_1").first()
        assertEquals("4", status.petId)
        assertEquals(GameLevel.Hard, status.level)
        assertEquals(listOf(50, 20), status.bestScores["germ_busters"])
        assertEquals(35, status.gameCoinsToday(afternoon))
        assertEquals(0, status.gameCoinsToday(afternoon.plusSeconds(86_400)))
        assertEquals(40, status.minutesLeft(afternoon))
        assertEquals(45, status.minutesLeft(afternoon.plusSeconds(86_400)))
        assertNull(status.lockMessage)
        assertEquals(LocalTime.of(20, 0), status.bedtime.start)
        assertEquals(ZoneId.of("America/Los_Angeles"), status.zone)
    }

    @Test
    fun `the lock gives the web's reasons in the web's order`() {
        val day = LocalDate.of(2026, 12, 25)
        val free = PlayStatus(minutesSaved = 10)
        val night = Instant.parse("2026-12-26T03:00:00Z")
        assertNull(free.lockAt(afternoon))
        assertEquals(PlayLock.Bedtime, free.lockAt(night))
        assertEquals(PlayLock.NoMinutesLeft, free.copy(minutesSaved = 0).lockAt(night))
        assertEquals(PlayLock.NoTimeToday, free.copy(minutesUsed = 60, usedDay = day, minutesSaved = 0).lockAt(afternoon))
        assertEquals(PlayLock.Paused, free.copy(paused = true, minutesUsed = 60, usedDay = day).lockAt(afternoon))
        assertNull(free.copy(minutesUsed = 60, usedDay = day.minusDays(1)).lockAt(afternoon))
        assertNull("nobody counts minutes", free.copy(minutesSaved = null).lockAt(afternoon))
    }

    @Test
    fun `bedtime starts and ends on the minute`() {
        val utc = ZoneId.of("UTC")
        val night = Bedtime(true, LocalTime.of(21, 0), LocalTime.of(7, 0))
        fun at(time: String) = Instant.parse("2026-12-25T${time}Z")
        assertTrue(!night.isAt(at("20:59:59"), utc) && night.isAt(at("21:00:00"), utc))
        assertTrue(night.isAt(at("06:59:59"), utc) && !night.isAt(at("07:00:00"), utc))
        val nap = Bedtime(true, LocalTime.of(13, 0), LocalTime.of(14, 0))
        assertTrue(nap.isAt(at("13:30:00"), utc) && !nap.isAt(at("14:00:00"), utc))
        assertTrue(!night.copy(enabled = false).isAt(at("23:00:00"), utc))
    }

    @Test
    fun `the level follows what the parent chose first`() {
        assertEquals(GameLevel.Medium, levelOf(emptyMap()))
        assertEquals(GameLevel.Easy, levelOf(mapOf("readingLevel" to "pre_reader")))
        assertEquals(GameLevel.Hard, levelOf(mapOf("readingLevel" to "pre_reader", "gameDifficulty" to "hard")))
        assertEquals(GameLevel.Hard, levelOf(mapOf("storyProfile" to mapOf("ageBand" to "7-8"))))
    }
}
