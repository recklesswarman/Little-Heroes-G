package com.littleheroes.core.data

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class HouseholdScreenTimeTest {
    private val kid = Kid("hero_1", "Juniper")
    private val path = "$HOME/heroes/hero_1"

    private suspend fun TestScope.ready(vararg profile: Pair<String, Any?>) = Setup(this)
        .apply {
            documents.put(HOME)
            documents.put(path, "name" to "Juniper", *profile)
        }
        .unlocked()

    private fun Setup.profile() = documents.saved.value.getValue(path)
    private fun Setup.stamp(field: String) = (profile()["profileFieldStamps"].asFields()?.get(field) as? Long)

    @Test
    fun `a profile nobody set has the web's defaults`() = runTest {
        val setup = ready()
        assertEquals(
            KidScreenTime(kid, 45, 0, false, ScreenRules(60, 2, "")),
            setup.services.screenTime.kids.first().single(),
        )
    }

    @Test
    fun `only today's minutes count as used, and the limit caps what can be played`() = runTest {
        val setup = ready("screenTimeMinutes" to 45L, "screenTimeUsedToday" to 50L, "screenTimeUsageDate" to "Mon Jan 01 2001")
        assertEquals(0, setup.services.screenTime.kids.first().single().usedToday)
        setup.documents.put(path, "screenTimeMinutes" to 45L, "screenTimeUsedToday" to 50L, "screenTimeUsageDate" to webDate(setup.now()))
        runCurrent()
        val today = setup.services.screenTime.kids.first().single()
        assertEquals(50, today.usedToday)
        assertEquals(10, today.canPlay)
    }

    @Test
    fun `minutes are added to the server's count and never go below zero`() = runTest {
        val setup = ready("screenTimeMinutes" to 20L)
        setup.services.screenTime.addMinutes(kid, 15)
        assertEquals(35L, setup.profile()["screenTimeMinutes"])
        setup.services.screenTime.addMinutes(kid, -100)
        assertEquals(0L, setup.profile()["screenTimeMinutes"])
    }

    @Test
    fun `pause and rules are stamped, so the web keeps the newer change`() = runTest {
        val setup = ready()
        setup.services.screenTime.setPaused(kid, true)
        setup.services.screenTime.setRules(kid, ScreenRules(30, 5, "  "))
        assertEquals(true, setup.profile()["isScreenTimePaused"])
        assertEquals(30, setup.profile()["dailyMaxScreenTime"])
        assertEquals(5, setup.profile()["screenTimeRate"])
        assertEquals(WEB_LOCK_MESSAGE, setup.profile()["screenTimeLockMessage"])
        listOf("isScreenTimePaused", "dailyMaxScreenTime", "screenTimeRate", "screenTimeLockMessage").forEach {
            assertTrue(it, setup.stamp(it) != null)
        }
    }

    @Test
    fun `a change waits for the PIN`() = runTest {
        val setup = Setup(this).apply {
            documents.put(HOME)
            documents.put(path, "name" to "Juniper")
        }
        setup.serverUnlocksWith1234()
        val change = backgroundScope.async { setup.services.screenTime.setPaused(kid, true) }
        runCurrent()
        assertFalse("isScreenTimePaused" in setup.profile())
        assertEquals(listOf(WaitingTask(ParentTask.ChangeScreenTime, "Juniper")), setup.services.unlock.waitingTasks.value)
        setup.services.unlock.unlockWithPin("1234")
        change.await()
        assertEquals(true, setup.profile()["isScreenTimePaused"])
    }

    @Test
    fun `each change leaves the web's line in the history, and keeps the older ones`() = runTest {
        val setup = ready("screenTimeMinutes" to 20L)
        setup.documents.put(HOME, "stateSnapshot" to mapOf("taskLedgerLogs" to listOf(mapOf("id" to 1L, "action" to "Older"))))
        setup.services.screenTime.addMinutes(kid, 15)
        setup.services.screenTime.setPaused(kid, true)
        val log = (setup.documents.saved.value.getValue(HOME)["taskLedgerLogs"] as List<*>).map { it.asFields()!! }
        assertEquals(
            listOf("Parent PAUSED / LOCKED screen time for Juniper", "Parent granted +15m screen time bonus for Juniper", "Older"),
            log.map { it["action"] },
        )
        assertEquals("New balance: 35 minutes", log[1]["payout"])
        assertEquals("Juniper", log[1]["kid"])
        assertEquals("Recorded", log[1]["status"])
    }

    @Test
    fun `a refused change is reported`() = runTest {
        val setup = ready()
        setup.documents.updateError = java.io.IOException("refused")
        assertTrue(reasonOf { setup.services.screenTime.setPaused(kid, true) } != null)
    }
}
