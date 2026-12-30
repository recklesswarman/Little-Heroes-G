package com.littleheroes.core.data

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.IOException

/** It is 1 PM for this family. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class RexTalkTest {
    private val sent = mutableListOf<Pair<String, Fields>>()

    /** What each address answers. Nothing there means that it can't be reached. */
    private val answers = mutableMapOf<String, String>()
    private var thinking: CompletableDeferred<Unit>? = null

    private val web = HomeServer { path, _, json ->
        sent += path to parseJsonObject(json!!)!!
        thinking?.await()
        ServerAnswer(200, (answers[path] ?: throw IOException("gone")).encodeToByteArray())
    }

    private fun TestScope.home(vararg settings: Pair<String, Any?>, hero: Map<String, Any?> = emptyMap()) = Setup(this, homeServer = web).apply {
        documents.put(
            HOME,
            "parentSettings" to mapOf("storyControls" to mapOf("avoidTopics" to listOf("Spiders")), *settings),
            "taskForest" to listOf(
                mapOf("id" to "feed_dog", "title" to "Feed Biscuit", "points" to 10L),
                mapOf("id" to "bedtime_brush", "title" to "Brush your teeth", "points" to 10L, "isAR" to true),
            ),
            "habitIslands" to emptyList<Any?>(),
            "realLifeRewards" to listOf(
                mapOf("id" to "movie", "title" to "Movie night", "costPoints" to 60L), mapOf("id" to "pizza", "title" to "Pizza night", "costPoints" to 100L),
            ),
        )
        documents.put("$HOME/ledger_config/household", "timeZone" to "America/New_York")
        documents.put("$HOME/catalog/movie", "itemId" to "movie", "kind" to "reward", "costPoints" to 60L)
        for ((id, name) in listOf("hero_1" to "Juniper", "hero_2" to "Otis")) {
            documents.put("$HOME/heroes/$id", "id" to id, "name" to name, *hero.toList().toTypedArray())
            documents.put("$HOME/wallets/$id", "balances" to mapOf("GOLD_POINTS" to 85L))
        }
        services.kid.players.choose("hero_1")
        runCurrent()
    }

    private val Setup.rex get() = services.kid.rex
    private fun says(reply: String, actions: String = "[]") {
        answers["/api/rex/agent"] = """{"reply":"$reply","actions":$actions}"""
    }

    private fun Setup.talks() = documents.saved.value.getValue("$HOME/heroes/hero_1").number("companionTurnsToday")

    @Test
    fun `Rex gets the kid's own day and the parent's rules`() = runTest {
        val setup = home("tone" to "gentle")
        says("*Happy hop!* Two to go, Juniper!")
        assertEquals(RexAnswer.Said("Two to go, Juniper!", RexCard.Quests), setup.rex.talk().say(" What is  left? ", RexQuestion.Left))
        val (path, body) = sent.single()
        assertEquals("/api/rex/agent", path)
        assertEquals("What is left?", body["message"])
        val chores = body["agentContext"].asFields()!!["chores"] as List<*>
        assertEquals(setOf("feed_dog" to false, "bedtime_brush" to true), chores.map { it.asFields()!!["id"] to it.asFields()!!["needsGame"] }.toSet())
        val rules = body["parentRules"].asFields()!!
        assertEquals("gentle" to listOf("spiders"), rules["tone"] to rules["avoidTopics"])
        assertEquals(1L, setup.talks())
    }

    @Test
    fun `Rex remembers this conversation and not the one before`() = runTest {
        val setup = home()
        says("I like dinosaurs too!")
        val talk = setup.rex.talk()
        talk.say("I like dinosaurs")
        talk.say("Which one?")
        assertEquals(listOf("I like dinosaurs", "I like dinosaurs too!"), (sent.last().second["history"] as List<*>).map { it.asFields()!!["text"] })
        setup.rex.talk().say("Hello")
        assertEquals(emptyList<Any?>(), sent.last().second["history"])
        assertEquals(3L, setup.talks())
    }

    @Test
    fun `a topic the parent blocked never leaves the tablet`() = runTest {
        val setup = home()
        says("Spiders have eight legs.")
        assertEquals(RexAnswer.OtherTopic, setup.rex.talk().say("Tell me about spiders"))
        assertEquals(emptyList<Any?>(), sent)
        assertNull(setup.talks())
        val event = (setup.server.last("logStorySafety").args["events"] as List<*>).single()
        assertEquals(mapOf("kind" to "chat-message-blocked", "reason" to "avoid-topic"), event)
    }

    @Test
    fun `an answer that isn't for kids is not shown and does nothing`() = runTest {
        val setup = home()
        says("A scary monster ate it.", """[{"type":"submit_chore","choreId":"feed_dog"}]""")
        assertEquals(RexAnswer.OtherTopic, setup.rex.talk().say("I fed Biscuit"))
        assertEquals(QuestState.ToDo, setup.rex.facts.first().quests.first { it.id == "feed_dog" }.state)
        val event = (setup.server.last("logStorySafety").args["events"] as List<*>).single()
        assertEquals(mapOf("kind" to "chat-reply-blocked", "reason" to "blocked-term"), event)
        assertFalse("recordActivity" in setup.server.actions())
    }

    @Test
    fun `a chore goes to the parent once, though Rex hears it twice`() = runTest {
        val setup = home()
        says("Great helping! I told your parent.", """[{"type":"submit_chore","choreId":"feed_dog"}]""")
        val talk = setup.rex.talk()
        val both = listOf(async { talk.say("I fed Biscuit!") }, async { setup.rex.finish("feed_dog") })
        both.forEach { it.await() }
        assertEquals(RexCard.Sent("feed_dog"), (both[0].await() as RexAnswer.Said).card)
        assertEquals(1, setup.server.calls.count { it.action == "recordActivity" })
        assertFalse(setup.rex.finish("feed_dog"))
    }

    @Test
    fun `brushing only counts in the battle`() = runTest {
        val setup = home()
        says("Yay, clean teeth!", """[{"type":"submit_chore","choreId":"bedtime_brush"}]""")
        assertEquals(RexCard.Page(RexPage.Brushing), (setup.rex.talk().say("I brushed") as RexAnswer.Said).card)
        assertFalse("recordActivity" in setup.server.actions())
    }

    @Test
    fun `a reward is only asked for after the kid's yes`() = runTest {
        val setup = home()
        says("You can get movie night!", """[{"type":"request_reward","rewardId":"movie"}]""")
        assertEquals(RexCard.Reward("movie"), (setup.rex.talk().say("Can I have movie night?") as RexAnswer.Said).card)
        assertFalse("requestReward" in setup.server.actions())
        setup.rex.ask(setup.rex.facts.first().treats.first { it.id == "movie" }, "try1")
        assertEquals("hold_reward_try1", setup.server.last("requestReward").args["requestId"])
    }

    @Test
    fun `Rex offers kid pages and never the parent's`() = runTest {
        val setup = home()
        says("Off we go!", """[{"type":"navigate","view":"battle"}]""")
        assertEquals(RexCard.Page(RexPage.Brushing), (setup.rex.talk().say("I want to brush") as RexAnswer.Said).card)
        says("Off we go!", """[{"type":"navigate","view":"parent_portal"}]""")
        assertNull((setup.rex.talk().say("Open settings") as RexAnswer.Said).card)
    }

    @Test
    fun `Rex sleeps from his own bedtime`() = runTest {
        assertEquals(RexDoor.Open, home("bedtimeHour" to 19L).rex.door.first())
        val setup = home("bedtimeHour" to 19L)
        testScheduler.advanceTimeBy(6 * 3_600_000L)
        runCurrent()
        assertEquals(RexDoor.Asleep, setup.rex.door.first())
        assertEquals(RexAnswer.Closed(RexDoor.Asleep), setup.rex.talk().say("Hi"))
        assertEquals(emptyList<Any?>(), sent)
    }

    @Test
    fun `a parent can turn talking off`() = runTest {
        val setup = home("companionEnabled" to false)
        assertEquals(RexDoor.Resting, setup.rex.door.first())
        assertEquals(RexAnswer.Closed(RexDoor.Resting), setup.rex.talk().say("Hi"))
        assertEquals(emptyList<Any?>(), sent)
    }

    @Test
    fun `the talks of a day run out, and yesterday's don't count`() = runTest {
        val used = home("maxDailyTurns" to 10L, hero = mapOf("companionTurnsToday" to 9L, "companionTurnsDate" to webDate(START)))
        says("Hi there, Juniper!")
        used.rex.talk().say("Hi")
        runCurrent()
        assertEquals(RexDoor.AllUsed, used.rex.door.first())
        assertEquals(RexAnswer.Closed(RexDoor.AllUsed), used.rex.talk().say("Hi"))
        assertEquals(1, sent.size)
        val yesterday = home("maxDailyTurns" to 10L, hero = mapOf("companionTurnsToday" to 10L, "companionTurnsDate" to "Thu Dec 24 2026"))
        assertEquals(RexDoor.Open, yesterday.rex.door.first())
    }

    @Test
    fun `another kid took the tablet while Rex was thinking`() = runTest {
        val setup = home()
        says("Great helping! I told your parent.", """[{"type":"submit_chore","choreId":"feed_dog"}]""")
        thinking = CompletableDeferred()
        var reason: Reason? = null
        val asked = launch { reason = reasonOf { setup.rex.talk().say("I fed Biscuit!") } }
        runCurrent()
        assertEquals(1, sent.size)
        setup.services.kid.players.choose("hero_2")
        runCurrent()
        thinking!!.complete(Unit)
        asked.join()
        assertEquals(Reason.NotAllowed, reason)
        assertFalse("recordActivity" in setup.server.actions())
    }

    @Test
    fun `the next helper answers when one doesn't`() = runTest {
        val setup = home()
        answers["/api/rex/chat"] = """{"reply":"Rawr, hello Juniper!","habitAwarded":"feed_dog","suggestedAction":"navigate:shop"}"""
        assertEquals(RexAnswer.Said("Rawr, hello Juniper!", RexCard.Page(RexPage.Shop)), setup.rex.talk().say("Hi"))
        // It can name a habit to give. Only a parent's yes brings points.
        assertFalse("recordActivity" in setup.server.actions())
        answers.clear()
        setup.helpers.chat = { mapOf("reply" to "Hello again, Juniper!") }
        assertEquals(RexAnswer.Said("Hello again, Juniper!", null), setup.rex.talk().say("Hi"))
        assertEquals(listOf("spiders"), setup.helpers.chatted!!["avoidTopics"])
    }

    @Test
    fun `without a connection nothing is sent or counted`() = runTest {
        val setup = home()
        setup.online.value = false
        assertEquals(Reason.Offline, reasonOf { setup.rex.talk().say("Hi") })
        assertEquals(emptyList<Any?>(), sent)
        assertNull(setup.talks())
        assertTrue(setup.rex.cheers.first().isNotEmpty())
    }

    @Test
    fun `finds what a kid means`() {
        val treats = listOf("Friday Movie Night Choice", "Pizza night", "Ice cream").mapIndexed { i, title -> Treat("$i", title, "", 10, "") }
        assertEquals(RexCard.Reward("0"), cardFor("Can I have movie night?", treats))
        assertEquals(RexCard.Reward("1"), cardFor("pizza night please", treats))
        assertNull(cardFor("Good night Rex", treats))
        assertEquals(RexCard.Rewards, cardFor("I want a prize", treats))
        assertEquals(RexCard.Quests, cardFor("What do I still have to do today?", treats))
        assertEquals(RexCard.Week, cardFor("How is my week going?", treats))
        assertNull(cardFor("I like dinosaurs", treats))
    }
}
