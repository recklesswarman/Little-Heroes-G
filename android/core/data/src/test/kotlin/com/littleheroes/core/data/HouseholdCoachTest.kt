package com.littleheroes.core.data

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class HouseholdCoachTest {
    private val sent = mutableListOf<Pair<String, Fields>>()
    private var status = 200
    private var answer = """{"executive_summary":"A good week.","habit_focus_areas":["bedtime_rest"],"recommended_reward":"Story night",
        "routine_mastery_pillar":{"key_achievement":"Made the bed","actionable_tip":"Keep going"}}"""

    private val web = HomeServer { path, _, json ->
        sent += path to parseJsonObject(json!!)!!
        ServerAnswer(status, answer.encodeToByteArray())
    }

    private suspend fun TestScope.ready() = Setup(this, homeServer = web).apply {
        documents.put(HOME, "parentSettings" to mapOf("storyControls" to mapOf("avoidTopics" to listOf("spiders"))))
        documents.put("$HOME/heroes/hero_1", "name" to "Juniper", "focusHabits" to listOf("brushing_teeth"))
        documents.put("$HOME/wallets/hero_1", "balances" to emptyMap<String, Any?>())
    }.unlocked()

    @Test
    fun `the report gets the week and the blocked topics`() = runTest {
        val coaching = ready().services.coach.write("hero_1", 1)
        val (path, body) = sent.single()
        assertEquals("/api/rex/parent-report", path)
        assertEquals("Juniper", body["childName"])
        assertEquals("Last Week", body["weekLabel"])
        assertEquals(listOf("spiders"), body["avoidTopics"])
        assertEquals("A good week.", coaching.summary)
        assertEquals(listOf("bedtime_rest"), coaching.habits)
        assertEquals(PillarKind.Routines, coaching.pillars.single().kind)
    }

    @Test
    fun `a question goes with the records`() = runTest {
        val setup = ready()
        answer = """{"text":"Five days."}"""
        assertEquals("Five days.", setup.services.coach.ask("Streaks?"))
        val message = sent.single().second["message"] as String
        assertTrue(message.endsWith("Parent question: Streaks?"))
        assertTrue("Juniper" in message && "spiders" in message)
        assertEquals("parent", sent.single().second["assistantMode"])
    }

    @Test
    fun `a failed answer is not made up`() = runTest {
        val setup = ready()
        status = 503
        assertEquals(Reason.Unknown, reasonOf { setup.services.coach.write(null, 0) })
    }

    @Test
    fun `a suggested habit is added to what the kid has`() = runTest {
        val setup = ready()
        setup.services.coach.addFocusHabit(Kid("hero_1", "Juniper"), "bedtime_rest")
        assertEquals(listOf("brushing_teeth", "bedtime_rest"), setup.server.last("saveKidLearning").args["focusHabits"])
    }
}
