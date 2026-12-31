package com.littleheroes.core.data

import com.google.firebase.functions.FirebaseFunctionsException.Code
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import java.io.File
import java.time.Duration
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId

/** START is 1 PM in New York, the household's default time zone. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class HouseholdKidTest {
    private fun offline() = refusal(Code.UNAVAILABLE, "UNAVAILABLE")

    private fun family(vararg juniper: Pair<String, Any?>) = FakeDocuments().apply {
        put("$HOME/heroes/hero_1", "id" to "hero_1", "name" to "Juniper", "activePetId" to 1L, *juniper)
        put("$HOME/heroes/hero_2", "id" to "hero_2", "name" to "Otis")
        put("$HOME/wallets/hero_1", "balances" to mapOf("GOLD_POINTS" to 140L, "HABIT_TOKENS" to 85L, "HERO_XP" to 420L), "held" to mapOf("GOLD_POINTS" to 40L))
        put("$HOME/wallets/hero_2", "balances" to mapOf("HABIT_TOKENS" to 3L))
        put("$HOME/ledger_config/household", "timeZone" to "America/New_York")
    }

    private fun TestScope.juniperPlays(
        documents: FakeDocuments = family(),
        server: FakeServer = FakeServer(),
        device: FakeDevice = FakeDevice(),
        outbox: MemoryOutbox = MemoryOutbox(),
    ) = Setup(this, documents, server, device.apply { kidId = kidId ?: "hero_1" }, outbox = outbox).apply {
        services.kid
        runCurrent()
    }

    private fun Setup.recorded() = server.calls.filter { it.action == "recordActivity" }.map { it.args }

    // Who is playing

    @Test
    fun `asks who is playing once, and remembers it`() = runTest {
        val setup = Setup(this, family())
        val players = setup.services.kid.players
        runCurrent()
        assertEquals(listOf("Juniper", "Otis"), (players.player.value as Player.Nobody).kids.map { it.name })
        players.choose("hero_2")
        runCurrent()
        assertEquals("Otis", (players.player.value as Player.Playing).kid.name)
        assertEquals("hero_2", setup.device.kidId)
        players.chooseAgain()
        runCurrent()
        assertTrue(players.player.value is Player.Nobody)
    }

    @Test
    fun `an only kid is picked, and a removed one isn't there`() = runTest {
        val documents = family().apply { put("$HOME/wallets/hero_1", "archived" to true) }
        val players = juniperPlays(documents).services.kid.players
        assertEquals("Otis", (players.player.value as Player.Playing).kid.name)
    }

    @Test
    fun `the wallet follows the kid`() = runTest {
        val kid = juniperPlays().services.kid
        val juniper = kid.wallet.first()
        assertEquals(listOf(140L, 100L, 85L), listOf(juniper.goldPoints, juniper.goldPointsToSpend, juniper.coins))
        kid.players.choose("hero_2")
        runCurrent()
        assertEquals(3L, kid.wallet.first().coins)
    }

    @Test
    fun `a tablet joins without anyone signing in`() = runTest {
        val server = FakeServer().apply { role = "device" }
        val setup = Setup(this, family(), server, FakeDevice().apply { membership = null }, FakeSignIn(null))
        setup.services.account.joinAsKid(" test fam ")
        assertEquals(Account.Ready("TESTFAM", "uid_tablet", null, isParent = false), setup.services.account.account.value)
        assertEquals("", setup.documents.saved.value.getValue("user_households/uid_tablet")["email"])
    }

    @Test
    fun `a mistyped code makes no account`() = runTest {
        val setup = Setup(this, signIn = FakeSignIn(null))
        assertEquals(Reason.WrongSecret, reasonOf { setup.services.account.joinAsKid("a") })
        assertNull(setup.signIn.currentUser())
    }

    // Play time

    private val nineToSeven = HouseholdClock(Bedtime(true, LocalTime.of(21, 0), LocalTime.of(7, 0)), ZoneId.of("America/New_York"))
    private fun play(vararg hero: Pair<String, Any?>, wallet: Fields = emptyMap(), at: Instant = START) =
        playTimeOf(mapOf(*hero), wallet, nineToSeven, at)

    @Test
    fun `games close by the web's rules, in its order`() {
        val today = "screenTimeUsageDate" to webDate(START)
        assertEquals(PlayTime(45, null, gameCoinsLeft = 50), play())
        assertEquals(20, play("screenTimeMinutes" to 45L, "dailyMaxScreenTime" to 60L, "screenTimeUsedToday" to 40L, today).minutesLeft)
        // Yesterday's minutes don't count.
        assertEquals(45, play("screenTimeUsedToday" to 60L, "screenTimeUsageDate" to "Thu Dec 24 2026").minutesLeft)
        assertEquals(PlayLock.DailyLimit, play("screenTimeUsedToday" to 60L, today).lock)
        assertEquals(PlayLock.NoMinutesLeft, play("screenTimeMinutes" to 0L).lock)
        val night = Instant.parse("2026-12-26T02:00:00Z")
        assertEquals(PlayLock.Bedtime, play(at = night).lock)
        assertNull(play(at = night.minusSeconds(1)).lock)
        val paused = play("isScreenTimePaused" to true, at = night)
        assertEquals(PlayLock.Paused, paused.lock)
        assertTrue(paused.isBedtime)
    }

    @Test
    fun `web dates look like the browser's`() {
        assertEquals("Sat Dec 05 2026", webDate(Instant.parse("2026-12-05T12:00:00Z"), ZoneId.of("UTC")))
    }

    @Test
    fun `bedtime can also lie within one day`() {
        val nap = Bedtime(true, LocalTime.of(13, 0), LocalTime.of(15, 0))
        assertTrue(nap.isOn(LocalTime.of(13, 0)))
        assertFalse(nap.isOn(LocalTime.of(15, 0)))
        assertFalse(nap.copy(enabled = false).isOn(LocalTime.of(14, 0)))
    }

    @Test
    fun `game coins come from the wallet's own count of today`() {
        fun wallet(day: String, tokens: Long) = mapOf("activityCounts" to mapOf("game_coins" to mapOf("day" to day, "count" to 3L, "tokens" to tokens)))
        assertEquals(20L, play(wallet = wallet("2026-12-25", 30)).gameCoinsLeft)
        assertEquals(50L, play(wallet = wallet("2026-12-24", 50)).gameCoinsLeft)
        assertEquals(0L, play(wallet = wallet("2026-12-25", 80)).gameCoinsLeft)
    }

    @Test
    fun `a game closes when bedtime starts`() = runTest {
        val setup = juniperPlays(family().apply { put("$HOME/ledger_config/household", "bedtime" to mapOf("enabled" to true, "start" to "13:01", "end" to "15:00")) })
        val seen = mutableListOf<PlayLock?>()
        backgroundScope.launch { setup.services.kid.playTime.playTime.collect { seen += it.lock } }
        runCurrent()
        advanceTimeBy(Duration.ofMinutes(2).toMillis())
        assertEquals(listOf(null, PlayLock.Bedtime), seen)
    }

    @Test
    fun `played minutes add up, and start over the next day`() = runTest {
        val documents = family("screenTimeMinutes" to 12L, "screenTimeUsedToday" to 50L, "screenTimeUsageDate" to "Thu Dec 24 2026")
        val setup = juniperPlays(documents)
        fun hero() = documents.saved.value.getValue("$HOME/heroes/hero_1")
        setup.services.kid.playTime.played(5)
        runCurrent()
        assertEquals(listOf(7L, 5L, webDate(START)), listOf("screenTimeMinutes", "screenTimeUsedToday", "screenTimeUsageDate").map(hero()::get))
        setup.services.kid.playTime.played(10)
        runCurrent()
        assertEquals(listOf(0L, 15L), listOf("screenTimeMinutes", "screenTimeUsedToday").map(hero()::get))
        assertEquals(setOf("screenTimeUsedToday", "screenTimeUsageDate"), hero()["profileFieldStamps"].asFields()!!.keys)
    }

    private fun Setup.minutesSent() = server.calls.filter { it.action == "saveScreenMinutes" }.map { it.args }
    private fun entry(kid: String, day: String, minutes: Int) = mapOf("heroId" to kid, "day" to day, "minutes" to minutes)
    private val today = START.atZone(ZoneId.systemDefault()).toLocalDate()

    @Test
    fun `a day's whole count is sent now and then, and a removed kid's only once`() = runTest {
        val setup = juniperPlays()
        val time = setup.services.kid.playTime
        setup.server.answer = { mapOf("saved" to 0, "refused" to listOf(mapOf("index" to 0, "reason" to "kid"))) }
        repeat(7) {
            time.played(1)
            runCurrent()
            advanceTimeBy(60_000)
        }
        runCurrent()
        assertEquals(listOf(1, 6).map { listOf(entry("hero_1", "$today", it)) }, setup.minutesSent().map { it["days"] })
        assertEquals(1, setup.minutesSent().map { it["counter"] }.distinct().size)
        // The last minute goes out by itself, and then there is nothing left.
        advanceTimeBy(60 * 60_000)
        assertEquals(listOf(entry("hero_1", "$today", 7)), setup.minutesSent().last()["days"])
        assertEquals(3, setup.minutesSent().size)
        assertEquals(true, setup.services.kid.activities.sendWaiting())
        assertEquals(3, setup.minutesSent().size)
    }

    @Test
    fun `minutes played offline wait for days and count on their own day`() = runTest {
        val online = MutableStateFlow(false)
        val old = PlayedHere(
            "counter_of_this_tablet",
            listOf(PlayedDay("hero_1", "${today.minusDays(3)}", 20, sent = 5), PlayedDay("hero_1", "${today.minusDays(36)}", 9, sent = 9)),
        )
        val setup = Setup(
            this, family(), device = FakeDevice().apply { kidId = "hero_1" }, online = online, played = MemoryPlayed(mapOf("TESTFAM" to old)),
        )
        setup.services.kid.playTime
        runCurrent()
        setup.server.answer = { throw offline() }
        setup.services.kid.playTime.played(2)
        runCurrent()
        assertEquals(emptyList<Fields>(), setup.minutesSent())
        assertEquals(1, setup.timesAskedLater)
        assertEquals("Android's own try fails too", false, setup.services.kid.activities.sendWaiting())
        setup.server.calls.clear()
        setup.server.answer = { emptyMap<String, Any?>() }
        online.value = true
        runCurrent()
        val sent = setup.minutesSent().single()
        assertEquals("counter_of_this_tablet", sent["counter"])
        assertEquals(listOf(entry("hero_1", "${today.minusDays(3)}", 20), entry("hero_1", "$today", 2)), sent["days"])
        assertEquals(listOf(20 to 20, 2 to 2), setup.played.saved.getValue("TESTFAM").days.map { it.total to it.sent })
    }

    @Test
    fun `a refused save keeps the minutes and asks again later`() = runTest {
        val setup = juniperPlays()
        setup.server.answer = { throw refusal(Code.PERMISSION_DENIED, "Not a member") }
        setup.services.kid.playTime.played(1)
        runCurrent()
        assertEquals(1, setup.minutesSent().size)
        setup.server.answer = { emptyMap<String, Any?>() }
        advanceTimeBy(5 * 60_000 + 1)
        assertEquals(2, setup.minutesSent().size)
        assertEquals(1, setup.played.saved.getValue("TESTFAM").days.single().sent)
    }

    // Activities

    @Test
    fun `sends what the kid did, and says what the server paid`() = runTest {
        val setup = juniperPlays()
        setup.server.answer = {
            mapOf("alreadyDone" to false, "txnDoc" to mapOf("delta" to mapOf("HABIT_TOKENS" to 55, "HERO_XP" to 10), "levelBefore" to 2, "levelAfter" to 3))
        }
        assertEquals(Recorded.Saved(coins = 55, xp = 10, newLevel = 3), setup.services.kid.activities.record(Activity.habit("make_bed", "Make the bed")))
        assertEquals(
            mapOf(
                "heroId" to "hero_1", "activityType" to "habit", "activityId" to "make_bed", "taskId" to "make_bed",
                "title" to "Make the bed", "petId" to "1", "occurredAt" to START.toString(), "deviceId" to "dev_this",
            ),
            setup.recorded().single(),
        )
        assertEquals(emptyList<OutboxEntry>(), setup.outbox.saved)
    }

    @Test
    fun `a kid who never picked a pet earns sparks for the first one`() = runTest {
        val setup = juniperPlays(device = FakeDevice().apply { kidId = "hero_2" })
        setup.services.kid.activities.record(Activity.habit("make_bed", "Make the bed"))
        assertEquals(listOf("hero_2", "1"), listOf("heroId", "petId").map { setup.recorded().single()[it] })
    }

    @Test
    fun `only what can be repeated gets an ID of its own`() = runTest {
        val setup = juniperPlays()
        val activities = setup.services.kid.activities
        repeat(2) { activities.record(Activity.chore("set_table", "Set the table")) }
        activities.record(Activity.chore("brush_teeth_am", "Brush teeth"))
        activities.record(Activity.play("arcade", "maze", "Maze", coins = 15, roundId = "round_1"))
        val cycles = setup.recorded().map { it["cycleId"] }
        assertNotEquals(cycles[0], cycles[1])
        assertEquals(listOf(null, "round_1"), cycles.drop(2))
        assertEquals(15, setup.recorded().last()["requestedTokens"])
    }

    @Test
    fun `nothing more to earn today`() = runTest {
        val setup = juniperPlays()
        setup.server.answer = { mapOf("alreadyDone" to true, "alreadyPaidToday" to true) }
        assertEquals(Recorded.Saved(alreadyPaid = true), setup.services.kid.activities.record(Activity.habit("make_bed", "Bed")))
    }

    @Test
    fun `without a connection it waits, in order, with the time it was done`() = runTest {
        val setup = juniperPlays()
        setup.server.answer = { throw offline() }
        val activities = setup.services.kid.activities
        assertEquals(Recorded.Waiting, activities.record(Activity.habit("make_bed", "Bed")))
        advanceTimeBy(5_000)
        assertEquals(Recorded.Waiting, activities.record(Activity.chore("set_table", "Table")))
        assertEquals(listOf("make_bed", "set_table"), activities.unsent.first().map { it.id })

        setup.server.calls.clear()
        setup.server.answer = { emptyMap<String, Any?>() }
        advanceTimeBy(60_000)
        assertEquals(listOf("make_bed" to START.toString(), "set_table" to START.plusSeconds(5).toString()), setup.recorded().map { it["activityId"] to it["occurredAt"] })
        assertEquals(emptyList<UnsentActivity>(), activities.unsent.first())
    }

    @Test
    fun `sends as soon as the internet is back, also after a restart`() = runTest {
        val first = juniperPlays()
        first.server.answer = { throw offline() }
        first.online.value = false
        first.services.kid.activities.record(Activity.habit("make_bed", "Bed"))
        val sent = first.recorded().last()

        val second = juniperPlays(outbox = MemoryOutbox(first.outbox.saved))
        assertEquals(listOf(sent), second.recorded())
    }

    @Test
    fun `what waits is sent without a screen, and says when to try again`() = runTest {
        val setup = juniperPlays()
        val activities = setup.services.kid.activities
        setup.server.answer = { throw offline() }
        activities.record(Activity.habit("make_bed", "Bed"))
        assertTrue(setup.timesAskedLater > 0)
        assertEquals(false, activities.sendWaiting())
        assertEquals(0, setup.documents.timesWaited)

        setup.server.answer = { emptyMap<String, Any?>() }
        assertEquals(true, activities.sendWaiting())
        assertEquals(1, setup.documents.timesWaited)
        assertEquals(emptyList<OutboxEntry>(), setup.outbox.saved)
        assertEquals(true, activities.sendWaiting())
    }

    @Test
    fun `a tablet that left its household stops trying and keeps what waits`() = runTest {
        val setup = juniperPlays()
        val activities = setup.services.kid.activities
        setup.server.answer = { throw offline() }
        activities.record(Activity.habit("make_bed", "Bed"))
        setup.services.account.signOut()
        runCurrent()
        assertEquals(true, activities.sendWaiting())
        assertEquals(1, setup.outbox.saved.size)
    }

    @Test
    fun `an answer that got lost sends the same thing again`() = runTest {
        val setup = juniperPlays()
        setup.server.answer = { throw offline() }
        setup.services.kid.activities.record(Activity.chore("set_table", "Table"))
        setup.server.answer = { mapOf("alreadyDone" to true) }
        advanceTimeBy(61_000)
        assertEquals(1, setup.recorded().distinct().size)
        assertTrue(setup.recorded().size > 1)
    }

    @Test
    fun `a slow server doesn't keep the kid waiting`() = runTest {
        val setup = juniperPlays()
        setup.server.answer = {
            kotlinx.coroutines.delay(20_000)
            emptyMap<String, Any?>()
        }
        val answer = async { setup.services.kid.activities.record(Activity.habit("make_bed", "Bed")) }
        advanceTimeBy(9_000)
        assertEquals(Recorded.Waiting, answer.await())
        advanceTimeBy(12_000)
        assertEquals(1, setup.recorded().size)
        assertEquals(emptyList<OutboxEntry>(), setup.outbox.saved)
    }

    @Test
    fun `the kid hears a no, and it isn't kept`() = runTest {
        val setup = juniperPlays()
        setup.server.answer = { throw refusal(Code.FAILED_PRECONDITION, "activity already pending approval: make_bed") }
        assertEquals(Reason.Refused, reasonOf { setup.services.kid.activities.record(Activity.chore("make_bed", "Bed")) })
        assertEquals(emptyList<OutboxEntry>(), setup.outbox.saved)
    }

    @Test
    fun `a no that comes later is kept for a parent, and doesn't hold up the rest`() = runTest {
        val setup = juniperPlays()
        val activities = setup.services.kid.activities
        setup.server.answer = { throw offline() }
        activities.record(Activity.habit("make_bed", "Bed"))
        activities.record(Activity.habit("drink_water", "Water"))
        setup.server.answer = { if (it.args["activityId"] == "make_bed") throw refusal(Code.INVALID_ARGUMENT, "occurredAt is too long ago") else emptyMap<String, Any?>() }
        advanceTimeBy(61_000)
        val left = activities.unsent.first().single()
        assertEquals("make_bed" to true, left.id to left.failed)
        activities.dismiss(left.key)
        runCurrent()
        assertEquals(emptyList<UnsentActivity>(), activities.unsent.first())
    }

    @Test
    fun `a refused late chore is told to the household, and only then dropped here`() = runTest {
        val setup = juniperPlays()
        setup.server.answer = { throw offline() }
        setup.services.kid.activities.record(Activity.habit("make_bed", "Bed"))
        // A server without the action yet.
        setup.server.answer = {
            if (it.action == "recordActivity") throw refusal(Code.INVALID_ARGUMENT, "occurredAt is too long ago")
            throw refusal(Code.INVALID_ARGUMENT, "Unknown action")
        }
        setup.services.kid.activities.sendWaiting()
        runCurrent()
        assertTrue(setup.outbox.saved.single().failed)
        assertEquals(listOf("Bed"), setup.services.kid.activities.missed.first { it.isNotEmpty() }.map { it.title })

        // The app starts again, against a server that knows it.
        val next = juniperPlays(outbox = MemoryOutbox(setup.outbox.saved))
        next.server.answer = { mapOf("reported" to true) }
        next.services.kid.activities.sendWaiting()
        runCurrent()
        val report = next.server.calls.first { it.action == "reportMissedChore" }.args
        assertEquals("make_bed", report["call"].asFields()?.get("activityId"))
        assertTrue(next.outbox.saved.isEmpty())
    }

    @Test
    fun `a server error is tried a few times, behind the others' backs`() = runTest {
        val setup = juniperPlays()
        val activities = setup.services.kid.activities
        setup.server.answer = { if (it.args["activityId"] == "make_bed") throw refusal(Code.INTERNAL, "INTERNAL") else emptyMap<String, Any?>() }
        assertEquals(Recorded.Waiting, activities.record(Activity.habit("make_bed", "Bed")))
        assertEquals(Recorded.Saved(), activities.record(Activity.habit("drink_water", "Water")))
        advanceTimeBy(10 * 60_000)
        assertTrue(activities.unsent.first().single().failed)
        assertEquals(5, setup.recorded().count { it["activityId"] == "make_bed" })
    }

    @Test
    fun `another household never sees or sends it`() = runTest {
        val other = OutboxEntry("k", "OTHERFAM", "hero_1", "habit", "make_bed", "Bed", toJson(emptyMap<String, Any>()) as kotlinx.serialization.json.JsonObject)
        val setup = juniperPlays(outbox = MemoryOutbox(listOf(other)))
        assertEquals(emptyList<UnsentActivity>(), setup.services.kid.activities.unsent.first())
        assertEquals(emptyList<Fields>(), setup.recorded())
        assertEquals(listOf(other), setup.outbox.saved)
    }

    @Test
    fun `the file keeps everything, and a missing or broken one is empty`() {
        val file = File(RuntimeEnvironment.getApplication().noBackupFilesDir, "outbox.json")
        val entry = OutboxEntry("k", "TESTFAM", "hero_1", "habit", "make_bed", "Bed 🛏", toJson(mapOf("a" to 1L, "b" to listOf(true))) as kotlinx.serialization.json.JsonObject, tries = 2)
        assertEquals(emptyList<OutboxEntry>(), OutboxFile(file).load())
        OutboxFile(file).save(listOf(entry))
        assertEquals(listOf(entry), OutboxFile(file).load())
        file.writeText("[{")
        assertEquals(emptyList<OutboxEntry>(), OutboxFile(file).load())
    }
}
