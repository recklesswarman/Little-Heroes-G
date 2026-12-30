package com.littleheroes.core.data

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.LocalDate
import java.time.ZoneId
import kotlin.time.Duration.Companion.hours

/** START is Friday, December 25, 2026, 1 PM in New York. Juniper plays on this device. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class HomeScreenTest {
    private fun family() = FakeDocuments().apply {
        put(
            HOME,
            "habitIslands" to listOf(mapOf("id" to "bedtime_brush", "title" to "Brush teeth"), mapOf("id" to "drink_water", "title" to "Drink water")),
            "taskForest" to listOf(
                mapOf("id" to "set_table", "title" to "Set the table"),
                mapOf("id" to "for_otis", "title" to "Feed the cat", "heroIds" to listOf("hero_2")),
            ),
        )
        put("$HOME/heroes/hero_1", "id" to "hero_1", "name" to "Juniper", "brushStreakData" to mapOf("count" to 5L))
        put("$HOME/heroes/hero_2", "id" to "hero_2", "name" to "Otis", "brushStreakData" to mapOf("count" to 2L))
        put("$HOME/wallets/hero_1", "balances" to mapOf("GOLD_POINTS" to 140L))
        put("$HOME/wallets/hero_2", "balances" to mapOf("GOLD_POINTS" to 60L))
        put("$HOME/ledger_config/household", "timeZone" to "America/New_York")
    }

    private fun TestScope.setup(documents: FakeDocuments = family()) = Setup(this, documents, device = FakeDevice().apply { kidId = "hero_1" })

    @Test
    fun `any kid's day can be followed, and who plays stays the same`() = runTest {
        val setup = setup()
        val otis = setup.services.homeScreen.kid("hero_2").first()!!
        assertEquals(listOf<Any>("Otis", 4, 4, 60L, 2), listOf(otis.kid.name, otis.quests, otis.questsLeft, otis.goldPoints, otis.brushingDays))
        assertEquals(LocalDate.of(2026, 12, 25), otis.day)
        assertEquals(ZoneId.of("America/New_York"), otis.zone)
        assertEquals("hero_1", setup.device.kidId)
        assertEquals("hero_1", (setup.services.kid.players.player.first { it is Player.Playing } as Player.Playing).kid.id)
        assertEquals(3, setup.services.homeScreen.kid("hero_1").first()!!.quests)
    }

    @Test
    fun `what is done or waits for a parent isn't left`() = runTest {
        val setup = setup()
        val seen = mutableListOf<KidToday?>()
        setup.services.homeScreen.kid("hero_1").onEach { seen += it }.launchIn(backgroundScope)
        runCurrent()
        assertEquals(3, seen.last()!!.questsLeft)
        setup.documents.put("$HOME/approval_requests/req_1", "heroId" to "hero_1", "kind" to "task_points", "taskId" to "set_table", "status" to "pending")
        runCurrent()
        assertEquals(2, seen.last()!!.questsLeft)
    }

    @Test
    fun `a new day starts at the family's midnight`() = runTest {
        val setup = setup()
        val seen = mutableListOf<KidToday?>()
        setup.services.homeScreen.kid("hero_1").onEach { seen += it }.launchIn(backgroundScope)
        advanceTimeBy(10.hours)
        assertEquals(LocalDate.of(2026, 12, 25), seen.last()!!.day)
        advanceTimeBy(2.hours)
        assertEquals(LocalDate.of(2026, 12, 26), seen.last()!!.day)
    }

    @Test
    fun `a kid who left the family shows nobody, also when only one is left`() = runTest {
        val setup = setup()
        assertNull(setup.services.homeScreen.kid("hero_9").first())
        setup.documents.put("$HOME/wallets/hero_2", "archived" to true)
        runCurrent()
        assertNull(setup.services.homeScreen.kid("hero_2").first())
    }

    @Test
    fun `nothing is followed any more once nobody looks`() = runTest {
        val setup = setup()
        setup.services.kid
        runCurrent()
        val before = setup.documents.allActiveListeners()
        setup.services.homeScreen.kid("hero_2").first()
        advanceTimeBy(1.hours)
        assertEquals(before, setup.documents.allActiveListeners())
    }
}
