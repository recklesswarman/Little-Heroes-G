package com.littleheroes.core.data

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class HouseholdWeeklyReportTest {
    private val sent = mutableListOf<Fields>()
    private var status = 200
    private var answer = """{"ok":true,"sent":true}"""

    private val web = HomeServer { path, headers, json ->
        assertEquals("/api/report/weekly", path)
        assertEquals("TESTFAM", headers["X-Household-Code"])
        sent += parseJsonObject(json!!)!!
        ServerAnswer(status, answer.encodeToByteArray())
    }

    private suspend fun TestScope.ready() = Setup(this, homeServer = web).apply {
        documents.put(HOME, "stateSnapshot" to mapOf("movementSessionHistory" to listOf(mapOf("heroId" to "hero_1", "timestamp" to now().toEpochMilli()))))
        documents.put("$HOME/heroes/hero_1", "name" to "Juniper")
        documents.put("$HOME/wallets/hero_1", "balances" to mapOf("GOLD_POINTS" to 30L))
        documents.put("$HOME/task_logs/a", "heroId" to "hero_1", "taskTitle" to "Make the bed", "status" to "approved", "pointsAwarded" to 5L, "completedAt" to now().toString())
        documents.put("$HOME/approval_requests/r", "heroId" to "hero_1", "status" to "pending", "kind" to "reward", "title" to "Movie night")
    }.unlocked()

    @Test
    fun `the week counts the records, also a list kept in the snapshot`() = runTest {
        val week = ready().services.weeklyReport.weeks.first().single()
        assertEquals(1, week.chores)
        assertEquals(1, week.workouts)
        assertEquals(5L, week.points)
        assertEquals(listOf("Movie night"), week.rewardsWaiting)
    }

    @Test
    fun `sending gives the server the web's summaries`() = runTest {
        ready().services.weeklyReport.send()
        val hero = (sent.single()["heroes"] as List<*>).single().asFields()!!
        assertEquals("Juniper", hero["name"])
        assertEquals(30L, hero["pointsBalance"])
        assertEquals("TESTFAM", sent.single()["householdCode"])
    }

    @Test
    fun `a refusal is reported`() = runTest {
        val setup = ready()
        status = 429
        answer = """{"ok":false,"error":"Too many reports, try again in a minute."}"""
        assertEquals(Reason.TooManyTries, reasonOf { setup.services.weeklyReport.send() })
    }
}
