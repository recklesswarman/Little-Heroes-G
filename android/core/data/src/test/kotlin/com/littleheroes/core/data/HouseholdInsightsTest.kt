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
}
