package com.littleheroes.core.data

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.time.Instant

@OptIn(ExperimentalCoroutinesApi::class)
class HouseholdRexTalkTest {
    private fun seed(setup: Setup, settings: Fields = emptyMap(), timeZone: String = "UTC") {
        setup.documents.put(
            HOME,
            "parentSettings" to settings,
            "realLifeRewards" to listOf(
                mapOf("id" to "movie", "title" to "Movie night", "costPoints" to 60, "active" to true),
            ),
            "taskForest" to listOf(
                mapOf("id" to "feed_dog", "title" to "Feed Biscuit", "points" to 10L, "active" to true),
                mapOf("id" to "morning_brush", "title" to "Brush teeth", "points" to 10L, "active" to true),
            ),
        )
        setup.documents.put("$HOME/ledger_config/household", "timeZone" to timeZone)
        setup.documents.put("$HOME/heroes/hero_1", "name" to "Juniper", "activePetId" to "1")
        setup.documents.put(
            "$HOME/catalog/reward_movie",
            "kind" to "reward",
            "itemId" to "movie",
            "title" to "Movie night",
            "costPoints" to 60L,
            "active" to true,
        )
        setup.documents.put(
            "$HOME/wallets/hero_1",
            "goldPoints" to 85L,
            "heldGoldPoints" to 0L,
            "coins" to 40L,
            "xp" to 100L,
        )
    }

    @Test
    fun `resting state stops before sending`() = runTest {
        var hits = 0
        val setup = Setup(this, homeServer = { _, _, _ -> hits++; ServerAnswer(200, "{}".encodeToByteArray()) })
        seed(setup, mapOf("companionEnabled" to false))

        assertEquals(RexClosedReason.Resting, setup.services.kid.rexTalk.status("hero_1").first().closed)
        val answer = setup.services.kid.rexTalk.say("hero_1", "Hi Rex!")
        assertTrue(answer is RexAnswer.Closed && answer.reason == RexClosedReason.Resting)
        assertEquals(0, hits)
    }

    @Test
    fun `bedtime state stops before sending`() = runTest {
        var hits = 0
        val setup = Setup(this, homeServer = { _, _, _ -> hits++; ServerAnswer(200, "{}".encodeToByteArray()) })
        // START is 18:00 UTC -> 22:00 in Asia/Dubai, past bedtimeHour = 20.
        seed(setup, mapOf("bedtimeHour" to 20), timeZone = "Asia/Dubai")

        assertEquals(RexClosedReason.Asleep, setup.services.kid.rexTalk.status("hero_1").first().closed)
        val answer = setup.services.kid.rexTalk.say("hero_1", "Hi Rex!")
        assertTrue(answer is RexAnswer.Closed && answer.reason == RexClosedReason.Asleep)
        assertEquals(0, hits)
    }

    @Test
    fun `daily turn limit stops after max turns`() = runTest {
        var hits = 0
        val setup = Setup(
            this,
            homeServer = { _, _, _ ->
                hits++
                ServerAnswer(200, """{"reply":"Hello Juniper! Great job today!"}""".encodeToByteArray())
            },
        )
        seed(setup, mapOf("maxDailyTurns" to 1, "bedtimeHour" to 22))

        val first = setup.services.kid.rexTalk.say("hero_1", "Hi!")
        assertTrue(first is RexAnswer.Reply)
        assertEquals(RexClosedReason.OutOfTalks, setup.services.kid.rexTalk.status("hero_1").first().closed)

        val second = setup.services.kid.rexTalk.say("hero_1", "Hi again!")
        assertTrue(second is RexAnswer.Closed && second.reason == RexClosedReason.OutOfTalks)
        assertEquals(1, hits)
    }

    @Test
    fun `avoided topic is blocked locally and logged without calling server`() = runTest {
        var hits = 0
        val setup = Setup(this, homeServer = { _, _, _ -> hits++; ServerAnswer(200, "{}".encodeToByteArray()) })
        seed(
            setup,
            mapOf(
                "bedtimeHour" to 22,
                "storyControls" to mapOf("avoidTopics" to listOf("spiders")),
                "restrictedTopics" to listOf("ghosts"),
            ),
        )

        val answer = setup.services.kid.rexTalk.say("hero_1", "Tell me about ghosts!")
        assertTrue(answer is RexAnswer.OtherTopic)
        assertEquals(0, hits)
        assertTrue(setup.server.calls.any { it.action == "logStorySafety" })
    }

    @Test
    fun `blocked reply from server is replaced and actions dropped`() = runTest {
        val setup = Setup(
            this,
            homeServer = { _, _, _ ->
                ServerAnswer(
                    200,
                    """{"reply":"Visit www.example.com for a prize!","actions":[{"type":"navigate","view":"shop"}]}""".encodeToByteArray(),
                )
            },
        )
        seed(setup, mapOf("bedtimeHour" to 22))
        setup.server.answer = { call ->
            if (call.action == "recordActivity") {
                setup.documents.put(
                    "$HOME/approval_requests/req_1",
                    "status" to "pending",
                    "kidId" to "hero_1",
                    "taskId" to "feed_dog",
                )
            }
            emptyMap<String, Any?>()
        }

        val answer = setup.services.kid.rexTalk.say("hero_1", "Hello!") as RexAnswer.Reply
        assertTrue(answer.actions.isEmpty())
        assertTrue("www.example.com" !in answer.text)
        assertTrue(setup.server.calls.any { it.action == "logStorySafety" })
    }

    @Test
    fun `falls through agent to chat to chatWithPet then offline`() = runTest {
        val paths = mutableListOf<String>()
        val setup = Setup(
            this,
            homeServer = { path, _, _ ->
                paths += path
                when (path) {
                    "/api/rex/agent" -> ServerAnswer(500, ByteArray(0))
                    "/api/rex/chat" -> ServerAnswer(200, """{"reply":"From AGY chat! Great job today!","suggestedAction":"navigate:shop"}""".encodeToByteArray())
                    else -> throw IOException()
                }
            },
        )
        seed(setup, mapOf("bedtimeHour" to 22))
        setup.server.answer = { call ->
            if (call.action == "recordActivity") {
                setup.documents.put(
                    "$HOME/approval_requests/req_1",
                    "status" to "pending",
                    "kidId" to "hero_1",
                    "taskId" to "feed_dog",
                )
            }
            emptyMap<String, Any?>()
        }

        val fromChat = setup.services.kid.rexTalk.say("hero_1", "Hi!") as RexAnswer.Reply
        assertEquals(listOf("/api/rex/agent", "/api/rex/chat"), paths)
        assertEquals("From AGY chat! Great job today!", fromChat.text)
        assertEquals(listOf(RexAction.OpenPage(RexPageTarget.Shop)), fromChat.actions)

        // Now both HTTP routes fail -> falls back to chatWithPet
        paths.clear()
        val setup2 = Setup(this, homeServer = { path, _, _ -> paths += path; throw IOException() })
        seed(setup2, mapOf("bedtimeHour" to 22))
        setup2.helpers.petChat = { mapOf("reply" to "From cloud function! Keep going!") }

        val fromCf = setup2.services.kid.rexTalk.say("hero_1", "Hi!") as RexAnswer.Reply
        assertEquals(listOf("/api/rex/agent", "/api/rex/chat"), paths)
        assertEquals("From cloud function! Keep going!", fromCf.text)

        // When chatWithPet also fails -> Offline
        setup2.helpers.petChat = { null }
        assertEquals(RexAnswer.Offline, setup2.services.kid.rexTalk.say("hero_1", "Hi!"))
    }

    @Test
    fun `chore submitted once although asked twice and reward never sent automatically`() = runTest {
        val setup = Setup(
            this,
            homeServer = { _, _, _ ->
                ServerAnswer(
                    200,
                    """{"reply":"Great job feeding Biscuit and asking for movie night!","actions":[{"type":"submit_chore","choreId":"feed_dog"},{"type":"request_reward","rewardId":"movie"}]}""".encodeToByteArray(),
                )
            },
        )
        seed(setup, mapOf("bedtimeHour" to 22))
        setup.server.answer = { call ->
            if (call.action == "recordActivity") {
                setup.documents.put(
                    "$HOME/approval_requests/req_1",
                    "status" to "pending",
                    "kidId" to "hero_1",
                    "taskId" to "feed_dog",
                )
            }
            emptyMap<String, Any?>()
        }

        val first = setup.services.kid.rexTalk.say("hero_1", "I fed Biscuit and want movie night!") as RexAnswer.Reply
        advanceUntilIdle()
        assertTrue(first.actions.any { it is RexAction.ChoreSent && it.choreId == "feed_dog" })
        assertTrue(first.actions.any { it is RexAction.AskReward && it.rewardId == "movie" })

        val choreCallsAfterFirst = setup.server.calls.count { it.action == "recordActivity" }
        val rewardCalls = setup.server.calls.count { it.action == "requestReward" }
        assertEquals(1, choreCallsAfterFirst)
        assertEquals(0, rewardCalls)

        // Second time: chore is already waiting, so it must NOT be sent again.
        val second = setup.services.kid.rexTalk.say("hero_1", "I fed Biscuit again!") as RexAnswer.Reply
        assertTrue(second.actions.none { it is RexAction.ChoreSent })
        assertEquals(1, setup.server.calls.count { it.action == "recordActivity" })
    }

    @Test
    fun `offline returns Offline without consuming a daily turn`() = runTest {
        val setup = Setup(this, homeServer = { _, _, _ -> ServerAnswer(200, """{"reply":"Back online! Great job!"}""".encodeToByteArray()) })
        seed(setup, mapOf("maxDailyTurns" to 1, "bedtimeHour" to 22))
        setup.online.value = false

        assertEquals(RexAnswer.Offline, setup.services.kid.rexTalk.say("hero_1", "Hi!"))
        assertNull(setup.services.kid.rexTalk.status("hero_1").first().closed)

        setup.online.value = true
        assertTrue(setup.services.kid.rexTalk.say("hero_1", "Hi!") is RexAnswer.Reply)
        assertEquals(RexClosedReason.OutOfTalks, setup.services.kid.rexTalk.status("hero_1").first().closed)
    }
}
