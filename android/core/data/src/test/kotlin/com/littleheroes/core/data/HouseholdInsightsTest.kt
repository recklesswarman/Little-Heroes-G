package com.littleheroes.core.data

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.LocalDate
import java.time.ZoneId

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class HouseholdInsightsTest {
    @Test
    fun `records say whose, what day and how it ended`() = runTest {
        val setup = Setup(this)
        setup.documents.put("$HOME/heroes/hero_1", "name" to "Juniper", "streak" to 4L)
        setup.documents.put("$HOME/wallets/hero_1", "balances" to mapOf("GOLD_POINTS" to 30L, "HABIT_TOKENS" to 7L))
        setup.documents.put(
            "$HOME/task_logs/a", "heroId" to "hero_1", "taskTitle" to "Make the bed", "status" to "approved",
            "pointsAwarded" to 5L, "completedAt" to "2026-12-24T15:00:00Z",
        )
        setup.documents.put("$HOME/task_logs/b", "status" to "rejected", "completedAt" to "not a time", "dateString" to "12/3/2026")
        setup.documents.put("$HOME/task_logs/c", "status" to "pending", "completedAt" to "nothing to count it on")
        val records = setup.services.insights.records.first()
        val kid = records.kids.single()
        assertEquals(4, kid.streak)
        assertEquals(30L, kid.points)
        assertEquals(7L, kid.coins)
        val byId = records.tasks.associateBy { it.id }
        assertEquals(setOf("a", "b"), byId.keys)
        assertEquals(TaskStatus.Done, byId.getValue("a").status)
        assertEquals("2026-12-24T15:00:00Z", byId.getValue("a").at.toString())
        assertEquals(byId.getValue("a").at!!.atZone(ZoneId.systemDefault()).toLocalDate(), byId.getValue("a").day)
        assertEquals(TaskStatus.Refused, byId.getValue("b").status)
        assertEquals(LocalDate.of(2026, 12, 3), byId.getValue("b").day)
    }

    @Test
    fun `minutes of all devices add up, and a day before the record has none`() = runTest {
        val setup = Setup(this)
        val day = START.atZone(ZoneId.systemDefault()).toLocalDate()
        listOf("hero_1", "hero_2").forEach {
            setup.documents.put("$HOME/heroes/$it", "name" to it, "screenTimeUsedToday" to 30L, "screenTimeUsageDate" to webDate(START))
            setup.documents.put("$HOME/wallets/$it", "balances" to emptyMap<String, Any?>())
        }
        val without = setup.services.insights.records.first().kids.first()
        assertEquals(listOf(30, null), listOf(without.usedToday, without.usedOn(day.minusDays(1))))

        val days = mapOf("$day" to mapOf("phone_counter" to 20L, "tablet_counter" to 15L), "${day.minusDays(2)}" to mapOf("rest" to 4L, "phone_counter" to 5L))
        setup.documents.put(
            "$HOME/ledger_config/screenMinutes",
            "kids" to mapOf("hero_1" to mapOf("from" to "${day.minusDays(3)}", "days" to days), "hero_2" to mapOf("from" to "soon")),
        )
        val (first, second) = setup.services.insights.records.first { it.kids.first().minutesSince != null }.kids
        assertEquals(35, first.usedToday)
        assertEquals(listOf(0, 9, 0, null), (1L..4L).map { first.usedOn(day.minusDays(it)) })
        assertEquals(listOf(30, null), listOf(second.usedToday, second.usedOn(day.minusDays(1))))
    }

    @Test
    fun `the parents' history is read, also from the web's snapshot`() = runTest {
        val setup = Setup(this)
        setup.documents.put("$HOME/heroes/hero_1", "name" to "Juniper")
        setup.documents.put("$HOME/wallets/hero_1", "balances" to emptyMap<String, Any?>())
        setup.documents.put(
            HOME, "stateSnapshot" to mapOf(
                "taskLedgerLogs" to listOf(
                    mapOf("id" to 1_800_000_000_000L, "kid" to "Juniper", "action" to "Parent RESUMED screen time for Juniper", "payout" to "x"),
                    mapOf("id" to "no-time", "action" to "Undated"),
                ),
            ),
        )
        val note = setup.services.insights.records.first().notes.single()
        assertEquals("Juniper", note.kidName)
        assertEquals("Parent RESUMED screen time for Juniper", note.action)
    }

    @Test
    fun `wallet changes read the server's amounts, and holds are left out`() = runTest {
        val setup = Setup(this)
        setup.documents.put("$HOME/heroes/hero_1", "name" to "Juniper")
        setup.documents.put("$HOME/wallets/hero_1", "balances" to emptyMap<String, Any?>())
        setup.documents.put(
            "$HOME/ledger_transactions/buy", "type" to "SHOP_PURCHASE", "heroId" to "hero_1", "createdAt" to "2026-12-24T15:00:00Z",
            "delta" to mapOf("HABIT_TOKENS" to -150L), "refs" to mapOf("itemId" to "boots"),
        )
        setup.documents.put(
            "$HOME/ledger_transactions/trade", "type" to "REWARD_APPROVE_CAPTURE", "heroId" to "hero_1",
            "createdAt" to "2026-12-24T16:00:00Z", "delta" to mapOf("GOLD_POINTS" to -80L), "refs" to mapOf("itemId" to "movie"),
        )
        setup.documents.put(
            "$HOME/ledger_transactions/hold", "type" to "REWARD_REQUEST_HOLD", "heroId" to "hero_1", "createdAt" to "2026-12-24T14:00:00Z",
        )
        val changes = setup.services.insights.records.first().changes.associateBy { it.id }
        assertEquals(setOf("buy", "trade"), changes.keys)
        assertEquals(-150L, changes.getValue("buy").coins)
        assertEquals("boots", changes.getValue("buy").itemId)
        assertEquals(ChangeKind.Traded, changes.getValue("trade").kind)
        assertEquals(-80L, changes.getValue("trade").points)
    }
}
