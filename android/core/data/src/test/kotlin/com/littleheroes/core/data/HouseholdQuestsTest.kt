package com.littleheroes.core.data

import com.littleheroes.core.contract.DayPart
import com.google.firebase.functions.FirebaseFunctionsException.Code
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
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
import java.io.IOException
import java.time.Instant

/** START is Friday, December 25, 2026, 1 PM in New York: a day without school. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class HouseholdQuestsTest {
    private val habits = listOf(
        mapOf("id" to "drink_water", "title" to "Drink water", "points" to 5L),
        mapOf("id" to "bedtime_brush", "title" to "Brush teeth", "points" to 10L, "coins" to 15L),
    )
    private val chores = listOf(
        mapOf("id" to "set_table", "title" to "Set the table", "points" to 15L, "desc" to "Plates and forks."),
        mapOf("id" to "clean_toys", "title" to "Tidy the playroom", "points" to 20L),
        mapOf("id" to "for_otis", "title" to "Otis only", "heroIds" to listOf("hero_2")),
        mapOf("id" to "pack_bag", "title" to "Pack your bag", "schoolDaysOnly" to true),
        mapOf("id" to "yesterday", "title" to "Yesterday's event", "calendarShowOn" to "2026-12-24"),
    )

    private fun family(vararg household: Pair<String, Any?>) = FakeDocuments().apply {
        put(HOME, "habitIslands" to habits, "taskForest" to chores, *household)
        put("$HOME/heroes/hero_1", "id" to "hero_1", "name" to "Juniper", "brushStreakData" to mapOf("count" to 5L))
        put("$HOME/wallets/hero_1", "balances" to mapOf("GOLD_POINTS" to 140L))
        put("$HOME/ledger_config/household", "timeZone" to "America/New_York")
    }

    private fun TestScope.plays(documents: FakeDocuments = family(), server: FakeServer = FakeServer(), device: FakeDevice = FakeDevice()) =
        Setup(this, documents, server, device.apply { kidId = "hero_1" }).apply {
            services.kid
            runCurrent()
        }

    private fun FakeDocuments.receipt(id: String, type: String, task: String?, at: Instant = START, activityType: String = "task", points: Long = 0) = put(
        "$HOME/ledger_transactions/$id", "heroId" to "hero_1", "type" to type, "createdAt" to at.toString(),
        "refs" to mapOf("activityId" to task, "activityType" to activityType), "delta" to mapOf("GOLD_POINTS" to points),
    )

    private suspend fun Setup.states() = services.kid.quests.today.first().associate { it.id to it.state }

    @Test
    fun `one list for today, with what a parent wants to work on first`() = runTest {
        val today = plays().services.kid.quests.today.first()
        // No focus chosen: the web's own, brushing and then tidying.
        assertEquals(listOf("bedtime_brush", "clean_toys", "drink_water", "set_table"), today.map { it.id })
        assertTrue(today.first().isBrushing)
        val table = today.last()
        assertEquals(listOf<Any>("Plates and forks.", 15L, false), listOf(table.description, table.goldPoints, table.isBrushing))
    }

    @Test
    fun `lists in their own documents win over old copies`() = runTest {
        val documents = family("domainSyncMode" to "subcollections").apply {
            put("$HOME/habits/drink_water", "title" to "Drink water", "_sortIndex" to 0L)
            put("$HOME/tasks/b", "title" to "First", "_sortIndex" to 0L)
            put("$HOME/tasks/a", "title" to "Second", "_sortIndex" to 1L)
        }
        assertEquals(listOf("Drink water", "First", "Second"), plays(documents).services.kid.quests.today.first().map { it.title })
    }

    @Test
    fun `done, waiting for a yes, and one more try`() = runTest {
        val documents = family()
        val setup = plays(documents)
        documents.receipt("act_hero_1_habit_drink_water_2026-12-25", "EARN_ACTIVITY", "drink_water", activityType = "habit")
        documents.receipt("act_hero_1_task_set_table_2026-12-24", "EARN_ACTIVITY", "set_table", START.minusSeconds(80_000))
        documents.put("$HOME/approval_requests/req_1", "heroId" to "hero_1", "kind" to "task_points", "taskId" to "clean_toys", "status" to "pending")
        runCurrent()
        var states = setup.states()
        assertEquals(QuestState.Done, states["drink_water"])
        assertEquals(QuestState.ToDo, states["set_table"])
        assertEquals(QuestState.Waiting, states["clean_toys"])

        documents.receipt("reject_1", "REJECT_TASK_CLAWBACK", "drink_water", START.plusSeconds(60))
        runCurrent()
        states = setup.states()
        assertEquals(QuestState.TryAgain, states["drink_water"])
    }

    @Test
    fun `a brush that still waits from yesterday doesn't close today's`() = runTest {
        val documents = family()
        val setup = plays(documents)
        fun ask(id: String, task: String, at: java.time.Instant) = documents.put(
            "$HOME/approval_requests/$id", "heroId" to "hero_1", "kind" to "task_points", "taskId" to task, "status" to "pending",
            "createdAt" to at.toString(),
        )
        ask("req_1", "morning_brush", START.minusSeconds(86_400))
        ask("req_2", "clean_toys", START.minusSeconds(86_400))
        runCurrent()
        assertEquals(setOf("clean_room"), (setup.services.kid.quests as HouseholdQuests).waiting.first())
        assertEquals(QuestState.ToDo, (setup.services.kid.quests as HouseholdQuests).stateOf("morning_brush").first())

        ask("req_3", "morning_brush", START)
        runCurrent()
        assertEquals(QuestState.Waiting, (setup.services.kid.quests as HouseholdQuests).stateOf("morning_brush").first())
    }

    @Test
    fun `a finished quest without a connection waits on the tablet`() = runTest {
        val server = FakeServer().apply { answer = { if (it.action == "recordActivity") throw refusal(Code.UNAVAILABLE, "UNAVAILABLE") else emptyMap<String, Any?>() } }
        val setup = plays(server = server)
        val quests = setup.services.kid.quests
        assertEquals(Recorded.Waiting, quests.finish(quests.today.first().last()))
        runCurrent()
        assertEquals(QuestState.Sending, setup.states()["set_table"])
    }

    @Test
    fun `finishing sends the chore and writes the line the reports read`() = runTest {
        val server = FakeServer().apply { answer = { mapOf("txnId" to "act_x", "awarded" to mapOf("HABIT_TOKENS" to 10L)) } }
        val setup = plays(server = server)
        val quests = setup.services.kid.quests
        assertTrue(quests.finish(quests.today.first().last()) is Recorded.Saved)
        runCurrent()
        val sent = server.last("recordActivity").args
        assertEquals("set_table", sent["taskId"])
        val log = setup.documents.saved.value.filterKeys { it.startsWith("$HOME/task_logs/compl_") }.values.single()
        assertEquals(
            listOf<Any?>("set_table", "Set the table", "Task Forest", 15L, "pending", "req_act_x"),
            listOf("taskId", "taskTitle", "zone", "pointsAwarded", "status", "approvalRequestId").map { log[it] },
        )
    }

    @Test
    fun `the map has today's quests in the order of the day`() = runTest {
        val stops = plays().services.kid.quests.stops.first()
        assertEquals(listOf("drink_water", "clean_toys", "set_table", "bedtime_brush"), stops.map { it.quest.id })
        assertEquals(listOf(DayPart.Afternoon, DayPart.Bedtime), listOf(stops.first().part, stops.last().part))
    }

    private val jpeg = byteArrayOf(1, 2, 3)
    private fun Setup.sentProof() = server.last("recordActivity").args["photoProof"].asFields()!!

    @Test
    fun `a photo goes to the household's folder, and the check to the parent`() = runTest {
        val setup = plays()
        setup.helpers.answer = { mapOf("confidenceScore" to 94L, "parentRecommendation" to "Approve", "badgeEarned" to "Hero Star") }
        val quests = setup.services.kid.quests
        quests.finishWithPhoto(quests.today.first().last(), jpeg)
        assertEquals(listOf("households/TESTFAM/chores/set_table_hero_1_${setup.now().toEpochMilli()}.jpg"), setup.helpers.uploaded)
        assertEquals(listOf<Any?>("AQID", "Set the table", "hero_1"), listOf("evidenceImageBase64", "taskTitle", "heroId").map { setup.helpers.checked!![it] })
        assertEquals(
            mapOf("hasPhotoProof" to true, "photoUrl" to PHOTOS + "o/1.jpg", "aiConfidence" to 94L, "aiFeedback" to "Approve", "badgeEarned" to "Hero Star"),
            setup.sentProof().mapValues { (_, value) -> if (value is Number) value.toLong() else value },
        )
    }

    @Test
    fun `a photo nobody checked says so`() = runTest {
        val setup = plays()
        setup.helpers.answer = { awaitCancellation() }
        val quests = setup.services.kid.quests
        quests.finishWithPhoto(quests.today.first().last(), jpeg)
        val proof = setup.sentProof()
        assertEquals(0L, proof.number("aiConfidence"))
        assertTrue("unavailable" in proof.text("aiFeedback")!!)
    }

    @Test
    fun `a photo that can't be sent records nothing`() = runTest {
        val setup = plays()
        setup.helpers.error = IOException()
        val quests = setup.services.kid.quests
        val table = quests.today.first().last()
        assertEquals(Reason.Offline, reasonOf { quests.finishWithPhoto(table, jpeg) })
        assertTrue("recordActivity" !in setup.server.actions())
        assertEquals(QuestState.ToDo, setup.states()["set_table"])
    }

    @Test
    fun `another kid, or nobody, gets no quest from a photo that was on its way`() = runTest {
        for (change in listOf<Setup.() -> Unit>({ services.kid.players.choose("hero_2") }, { signIn.signOut() })) {
            val setup = plays(family().apply { put("$HOME/heroes/hero_2", "id" to "hero_2", "name" to "Otis") })
            setup.helpers.answer = {
                setup.change()
                runCurrent()
                null
            }
            val quests = setup.services.kid.quests
            assertEquals(Reason.NotAllowed, reasonOf { quests.finishWithPhoto(quests.today.first().last(), jpeg) })
            assertTrue("recordActivity" !in setup.server.actions())
        }
    }

    private suspend fun Setup.extras() = services.kid.quests.extra.first()

    @Test
    fun `extra quests come from the server, by what the kid is like and what a parent blocked`() = runTest {
        val documents = family("parentSettings" to mapOf("storyControls" to mapOf("avoidTopics" to listOf("ghosts")))).apply {
            put("$HOME/heroes/hero_1", "id" to "hero_1", "name" to "Juniper", "gameDifficulty" to "easy", "activePetId" to "1")
            put("$HOME/reward_rules/ai_quest", "activityType" to "ai_quest", "points" to 10L)
        }
        val setup = plays(documents)
        setup.helpers.ideas = { mapOf("quests" to listOf(mapOf("id" to "jump", "title" to "Jump like a frog", "description" to "Five times!", "pointReward" to 99L))) }
        setup.services.kid.quests.askForExtra()
        runCurrent()
        val quest = setup.extras().single()
        assertEquals(listOf<Any>("jump", "Jump like a frog", 10L, true, QuestState.ToDo), listOf(quest.id, quest.title, quest.goldPoints, quest.isExtra, quest.state))
        val about = setup.helpers.asked!!
        assertEquals(
            listOf<Any?>("pre_reader", 3, "afternoon", listOf("ghosts"), "Rex"),
            listOf("readingLevel", "childAge", "timePhase", "avoidTopics", "petName").map { about[it] },
        )

        assertTrue(setup.services.kid.quests.finish(quest) is Recorded.Saved)
        runCurrent()
        val sent = setup.server.last("recordActivity").args
        assertEquals(listOf("ai_quest", "jump", "2026-12-25"), listOf("activityType", "activityId", "cycleId").map { sent[it] })
        // Counts once, also before the server's receipt is here.
        assertEquals(QuestState.Done, setup.extras().single().state)
        assertFalse(setup.extras().single().canFinish)
        assertEquals("AI Spark Quests", documents.saved.value.filterKeys { "/task_logs/" in it }.values.single()["zone"])
    }

    @Test
    fun `without the server the app has its own ideas, but never a blocked one`() = runTest {
        val setup = plays(family("parentSettings" to mapOf("storyControls" to mapOf("avoidTopics" to listOf("water", "toy")))))
        setup.services.kid.quests.askForExtra()
        runCurrent()
        val extras = setup.extras()
        assertEquals(3, extras.size)
        assertTrue(extras.none { "water" in "${it.title} ${it.description}".lowercase() || "toy" in "${it.title} ${it.description}".lowercase() })
        assertEquals(3, extras.map { it.id }.toSet().size)
    }

    @Test
    fun `another kid's extra quests stay theirs`() = runTest {
        val idea = mapOf("id" to "a", "title" to "For Otis")
        val setup = plays(family("heroAiQuestsMap" to mapOf("hero_2" to listOf(idea), "hero_1" to listOf(idea + ("heroId" to "hero_2")))))
        assertEquals(emptyList<Quest>(), setup.extras())
    }

    @Test
    fun `a pet's clothes and its habit raise the coins, and trips end sooner`() = runTest {
        val documents = family("customPets" to listOf(mapOf("id" to "custom_1", "name" to "Pip", "isCustom" to true, "assignedHabit" to "clean_room", "habitBonus" to "+20% coins"))).apply {
            put("$HOME/heroes/hero_1", "id" to "hero_1", "name" to "Juniper", "activePetId" to "custom_1")
            put("$HOME/inventory/i1", "ownerId" to "hero_1", "kind" to "pet", "itemId" to "custom_1", "qty" to 1L)
            put("$HOME/catalog/c1", "kind" to "pet", "itemId" to "custom_1", "costCoins" to 10L)
        }
        val setup = plays(documents)
        val quests = setup.services.kid.quests
        val today = quests.today.first().associateBy { it.id }
        quests.finish(today.getValue("clean_toys"))
        assertEquals(20, setup.server.last("recordActivity").args["buffPercentTokens"])
        quests.finish(today.getValue("set_table"))
        assertEquals(null, setup.server.last("recordActivity").args["buffPercentTokens"])
    }

    @Test
    fun `hero gear adds XP to the pet's, and no coins`() = runTest {
        suspend fun asked(worn: String?, changed: List<Map<String, Any?>> = emptyList(), clothes: String? = null): Pair<Any?, Any?> {
            val setup = plays(
                family("digitalGear" to changed).apply {
                    put(
                        "$HOME/heroes/hero_1", "id" to "hero_1", "name" to "Juniper", "activePetId" to "1", "equippedPetGear" to worn,
                        "equippedPetGearMap" to mapOf("1" to mapOf("masks" to clothes)),
                    )
                    put("$HOME/inventory/i1", "ownerId" to "hero_1", "kind" to "digital_gear", "itemId" to "goggles_aviator", "qty" to 1L)
                },
            )
            val quests = setup.services.kid.quests
            quests.finish(quests.today.first().first { it.id == "clean_toys" })
            return setup.server.last("recordActivity").args.let { it["buffPercentTokens"] to it["buffPercentXp"] }
        }
        val (coins, pet) = asked(null, clothes = "goggles_aviator")
        assertEquals("the goggles of the pet", 15, pet)
        assertEquals(coins to 15 + 8, asked("Butterfly Wings", clothes = "goggles_aviator"))
        assertEquals(coins to 15, asked("Wizard Hat", clothes = "goggles_aviator"))
        val more = listOf(mapOf("id" to "toy3d_gear_butterfly_wings", "statBonusPercent" to 20L))
        assertEquals("a parent changed it", coins to 15 + 20, asked("Butterfly Wings", more, clothes = "goggles_aviator"))
    }

    @Test
    fun `habits count once a day, other chores can be done again`() {
        fun quest(id: String, isHabit: Boolean) = Quest(id, id, "", isHabit, 0, 0, false, QuestState.Done)
        assertFalse(quest("drink_water", true).canFinish)
        assertFalse(quest("bedtime_brush", false).canFinish)
        assertTrue(quest("set_table", false).canFinish)
        assertFalse(quest("set_table", false).copy(state = QuestState.Waiting).canFinish)
    }

    @Test
    fun `a parent's answers are news until the kid has seen them`() = runTest {
        val documents = family().apply {
            receipt("old", "APPROVE_TASK_POINTS", "set_table", START.minusSeconds(200_000), points = 15)
            receipt("again", "REJECT_TASK_CLAWBACK", "gone", START.minusSeconds(60))
            receipt("yes", "APPROVE_TASK_POINTS", "clean_toys", START.minusSeconds(120), points = 20)
            receipt("play", "EARN_ACTIVITY", "x")
        }
        val setup = plays(documents)
        val quests = setup.services.kid.quests
        val news = quests.news.first()
        assertEquals(listOf(QuestNews.Kind.QuestYes, QuestNews.Kind.QuestAgain), news.map { it.kind })
        assertEquals(listOf<Any?>("Tidy the playroom", 20L), listOf(news[0].title, news[0].goldPoints))
        assertEquals(null, news[1].title)
        quests.seen(news[0])
        runCurrent()
        assertEquals(listOf("again"), quests.news.first().map { it.id })
        // Also after the app starts again.
        assertEquals(news[0].at, setup.device.newsSeen("hero_1"))
    }

    @Test
    fun `messages can be answered, and brushing days are counted`() = runTest {
        val documents = family().apply {
            put("$HOME/kid_messages/m1", "heroId" to "hero_1", "text" to "Great job today!", "sentAt" to START.toString())
            put("$HOME/kid_messages/m2", "heroId" to "hero_2", "text" to "For Otis", "sentAt" to START.toString())
        }
        val setup = plays(documents)
        val quests = setup.services.kid.quests
        val message = quests.messages.first().single()
        quests.answer(message, "heart")
        assertEquals(mapOf("messageId" to "m1", "reply" to "heart"), setup.server.last("replyToMessage").args.filterKeys { it == "messageId" || it == "reply" })
        assertEquals(5, quests.brushingDays.first())
        assertTrue("heart" in messageReplies)
    }

    @Test
    fun `a kid talks to the parents, and never answers another kid's message`() = runTest {
        val setup = plays()
        val parents = setup.services.kid.parentTalk
        parents.write(" Can we have pancakes? ", "uuid-1")
        assertEquals("Can we have pancakes?", setup.server.last("sendParentMessage").args["text"])
        parents.say(byteArrayOf(1, 2, 3), "uuid-2")
        val said = setup.server.last("sendParentMessage").args
        assertEquals(listOf<Any?>("AQID", "hero_1", "uuid-2"), listOf("audio", "heroId", "clientUuid").map { said[it] })
        val forOtis = KidMessage("m2", "hero_2", "For Otis", false, START)
        assertEquals(Reason.NoLongerThere, reasonOf { parents.say(byteArrayOf(1), "uuid-3", forOtis) })
        assertEquals(2, setup.server.calls.count { it.action == "sendParentMessage" })
    }
}
