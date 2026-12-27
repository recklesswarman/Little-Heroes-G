package com.littleheroes.core.data

import com.google.firebase.functions.FirebaseFunctionsException.Code
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.time.Instant

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class StorybookDataTest {
    private fun TestScope.home(vararg stories: Pair<String, Fields>, settings: Fields = emptyMap()) = Setup(this).apply {
        documents.put(HOME, "parentSettings" to settings, "pets" to listOf(mapOf("id" to "custom_1", "isCustom" to true, "name" to "Biscuit", "archetype" to "beast")))
        documents.saved.value += "$HOME/heroes/hero_1" to mapOf("name" to "Juniper", "activePetId" to "3")
        stories.forEach { (id, fields) -> documents.saved.value += "$HOME/bedtime_stories/$id" to fields }
        services.kid
        runCurrent()
    }

    private val Setup.book get() = services.kid.storybook
    private val act = mapOf("title" to "One", "text" to "Hello.\n\nGood night.")

    @Test
    fun `a kid sees their own stories, newest first`() = runTest {
        val setup = home(
            "old" to mapOf("heroName" to "Juniper", "title" to "Old", "savedAt" to 1000L, "acts" to listOf(act)),
            "new" to mapOf("heroId" to "hero_1", "title" to "New", "savedAt" to 2000L, "chapters" to listOf(act), "realmId" to "space", "constellationStickerId" to "cosmic_rocket", "isFavorite" to true),
            "other" to mapOf("heroId" to "hero_2", "heroName" to "Juniper", "acts" to listOf(act)),
            "empty" to mapOf("heroId" to "hero_1", "acts" to emptyList<Any>()),
        )
        val (new, old) = setup.book.saved.first().also { assertEquals(2, it.size) }
        assertEquals("New", new.title)
        assertEquals("Comet Hopper", new.sticker?.name)
        assertEquals(Instant.ofEpochMilli(2000), new.savedAt)
        assertEquals("Old", old.title)
        assertEquals(listOf("Hello.", "Good night."), old.chapters.single().blocks.map { it.text })
    }

    @Test
    fun `a chapter keeps its parts, and pictures only from the family`() {
        val chapter = mapOf(
            "title" to "End", "text" to "ignored", "childChoice" to "Sing", "imageUrl" to "https://example.com/a.jpg",
            "blocks" to listOf(mapOf("type" to "dialogue", "text" to "“Hi.”"), mapOf("type" to "whisper", "text" to "Shh"), mapOf("type" to "new", "text" to "x"), 4),
        )
        val read = chapter.toChapter()!!
        assertEquals(listOf(StoryBlock.Kind.Dialogue, StoryBlock.Kind.Whisper), read.blocks.map { it.kind })
        assertEquals("“Hi.”\n\nShh", read.text)
        assertEquals("Sing", read.choice)
        assertNull(read.pictureUrl)
        assertEquals("data:image/jpeg;base64,AA", (chapter + ("imageUrl" to "data:image/jpeg;base64,AA")).toChapter()!!.pictureUrl)
    }

    @Test
    fun `a favorite is saved the way the web merges it`() = runTest {
        val setup = home("one" to mapOf("heroId" to "hero_1", "title" to "One", "acts" to listOf(act)))
        setup.book.setFavorite(setup.book.saved.first().single(), true)
        runCurrent()
        val saved = setup.documents.saved.value.getValue("$HOME/bedtime_stories/one")
        assertEquals(true, saved["isFavorite"])
        assertEquals(START.toEpochMilli(), saved["favoriteUpdatedAt"])
        assertEquals("One", saved["title"])
        assertEquals(true, setup.book.saved.first().single().isFavorite)
    }

    @Test
    fun `the pet they have out reads, unless a parent picked another voice`() = runTest {
        val own = home().book.reader.first()
        assertEquals("Stego", own.petName)
        val picked = home(settings = mapOf("bedtimeNarratorPetIdByHero" to mapOf("hero_1" to "6"))).book.reader.first()
        assertEquals("Stego", picked.petName)
        assertEquals("bm_george", picked.voice.recorded)
    }

    private val rule = mapOf("tokens" to 15L, "xp" to 10L, "sparks" to 10L, "points" to 8L)

    private fun TestScope.evening(server: FakeServer = FakeServer()) = Setup(this, server = server, device = FakeDevice().apply { kidId = "hero_1" }).apply {
        documents.put(HOME, "pets" to emptyList<Any>())
        documents.put("$HOME/heroes/hero_1", "name" to "Juniper")
        documents.put("$HOME/ledger_config/household", "timeZone" to "America/New_York")
        documents.saved.value += "$HOME/reward_rules/pajamas_tidy" to rule
        documents.saved.value += "$HOME/reward_rules/bedtime_story" to rule + ("active" to false)
        services.kid
        runCurrent()
    }

    private fun Setup.receipt(id: String, type: String, activity: String) = documents.put(
        "$HOME/ledger_transactions/$id", "heroId" to "hero_1", "type" to "EARN_ACTIVITY", "createdAt" to START.toString(),
        "refs" to mapOf("activityId" to activity, "activityType" to type),
    )

    @Test
    fun `the evening follows today's receipts`() = runTest {
        val setup = evening()
        setup.receipt("act_hero_1_pajamas_tidy_pajamas_tidy_2026-12-24", "pajamas_tidy", "pajamas_tidy")
        setup.receipt("act_hero_1_toothbrush_battle_sugar_boss_2026-12-25_morning_brush", "toothbrush_battle", "sugar_boss")
        runCurrent()
        val start = setup.book.evening.first()
        assertEquals(Evening.Next.Teeth, start.next)
        assertEquals(StepPay(15, 10, 8), start.pajamas.pay)
        assertNull(start.story.pay)

        setup.receipt("act_hero_1_toothbrush_battle_sugar_boss_2026-12-25_bedtime_brush", "toothbrush_battle", "sugar_boss")
        setup.documents.put("$HOME/approval_requests/req", "heroId" to "hero_1", "kind" to "task_points", "taskId" to "clean_toys", "status" to "pending")
        runCurrent()
        val held = setup.book.evening.first()
        assertTrue(held.pajamas.isHeld)
        assertEquals(Evening.Next.Story, held.next)

        setup.receipt("act_hero_1_pajamas_tidy_pajamas_tidy_2026-12-25", "pajamas_tidy", "pajamas_tidy")
        setup.receipt("act_hero_1_bedtime_story_story_9_2026-12-25", "bedtime_story", "story_9")
        runCurrent()
        assertEquals(Evening.Next.Sleep, setup.book.evening.first().next)

        setup.documents.put("$HOME/approval_requests/req", "heroId" to "hero_1", "kind" to "task_points", "taskId" to "clean_toys", "status" to "approved")
        setup.documents.put(
            "$HOME/ledger_transactions/reject_1", "heroId" to "hero_1", "type" to "REJECT_TASK_CLAWBACK", "createdAt" to START.toString(),
            "refs" to mapOf("activityId" to "pajamas_tidy", "reversesTxnId" to "act_hero_1_pajamas_tidy_pajamas_tidy_2026-12-25"),
        )
        runCurrent()
        assertEquals(Evening.Next.Pajamas, setup.book.evening.first().next)
    }

    @Test
    fun `pajamas count for the family's day and are written down like on the web`() = runTest {
        val setup = evening(FakeServer().apply { answer = { mapOf("txnId" to "act_x") } })
        setup.book.finishPajamas(setup.book.evening.first())
        runCurrent()
        val sent = setup.server.last("recordActivity").args
        assertEquals(listOf<Any?>("pajamas_tidy", "pajamas_tidy", "2026-12-25"), listOf("activityType", "taskId", "cycleId").map { sent[it] })
        val log = setup.documents.saved.value.filterKeys { it.startsWith("$HOME/task_logs/") }.values.single()
        assertEquals(listOf<Any?>("pajamas_tidy", "Bedtime Sanctuary", 8L), listOf("taskId", "zone", "pointsAwarded").map { log[it] })
    }

    @Test
    fun `pajamas without a connection count here at once`() = runTest {
        val setup = evening(FakeServer().apply { answer = { throw refusal(Code.UNAVAILABLE, "UNAVAILABLE") } })
        assertEquals(Recorded.Waiting, setup.book.finishPajamas(setup.book.evening.first()))
        runCurrent()
        assertTrue(setup.book.evening.first().pajamas.isDone)
    }
}
