package com.littleheroes.core.data

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.IOException

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class StoryMakingTest {
    private val png = java.io.ByteArrayOutputStream().also { Bitmap.createBitmap(1000, 500, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    private val asked = mutableListOf<Fields>()
    private var headers = emptyMap<String, String>()
    private var status = 200
    private var isOffline = false
    private var events = emptyList<Fields>()
    private val painted = mutableListOf<Fields>()
    private var painting = "data:image/png;base64," + java.util.Base64.getEncoder().encodeToString(png)
    private var isStandIn = false
    private val looks = mutableListOf<Fields>()
    private var checks = 0
    private val verdicts = ArrayDeque<Fields?>()
    private val good = mapOf("characters" to 2L, "standingFacingViewer" to false, "hasLettering" to false, "hasAnimal" to true)

    /** Answers like createBedtimeStoryHandler in shared/storyEngine/httpHandlers.js. */
    private val writer = HomeServer { path, sent, json ->
        if (isOffline) throw IOException("offline")
        val body = parseJsonObject(json!!)!!
        if (path == "/api/gemini/picture-check") {
            checks++
            return@HomeServer ServerAnswer(200, toJson(mapOf("verdict" to verdicts.removeFirstOrNull())).toString().encodeToByteArray())
        }
        if (path == "/api/story/illustration") {
            if ((body["sessionId"] as String).startsWith("look_")) looks += body else painted += body
            return@HomeServer ServerAnswer(200, toJson(mapOf("success" to true, "imageUrl" to painting, "isFallback" to isStandIn)).toString().encodeToByteArray())
        }
        assertEquals("/api/gemini/bedtime-story", path)
        asked += body
        headers = sent
        val number = body.number("actNumber")
        val chapter = mapOf(
            "title" to "Chapter $number", "chapterText" to "Words $number. More.", "summary" to "Sum $number", "archetypeId" to "finders",
            "blocks" to listOf(mapOf("type" to "paragraph", "text" to "Words $number. More."), mapOf("type" to "whisper", "text" to "Shh")),
            "scenePlan" to mapOf("seed" to 7L, "scenes" to listOf(mapOf("id" to "scene_a", "prompt" to "A child <b>walks", "detailedPrompt" to "A child  walks at night."))),
            "storyBible" to mapOf(
                "title" to "The Bell", "archetypeId" to "finders", "plotDNA" to mapOf("conflict" to "lost bell"),
                "characters" to listOf(mapOf("name" to "Juniper", "role" to "hero"), mapOf("name" to "Pip", "role" to "moth", "traits" to listOf("brave"))),
            ),
            "safetyEvents" to events.also { events = emptyList() },
        )
        ServerAnswer(status, toJson(chapter).toString().encodeToByteArray())
    }

    private fun TestScope.home(vararg hero: Pair<String, Any?>, ledger: FakeServer = FakeServer()) =
        Setup(this, server = ledger, device = FakeDevice().apply { kidId = "hero_1" }, homeServer = writer).apply {
            documents.put(
                HOME, "pets" to emptyList<Any>(),
                "parentSettings" to mapOf("storyControls" to mapOf("avoidTopics" to listOf("Spiders"), "researchEnabled" to false), "restrictedTopics" to listOf("thunder")),
            )
            documents.put("$HOME/heroes/hero_1", "name" to "Juniper", "activePetId" to "1", *hero)
            documents.put("$HOME/ledger_config/household", "timeZone" to "America/New_York")
            services.kid
            runCurrent()
        }

    private val Setup.maker get() = services.kid.storyMaker
    private val plan = StoryPlan("dino_jungle", "helping_friends", wish = " a moon picnic ", friends = listOf(StoryFriend("Pip", "moth", "brave")), sparks = listOf(StorySpark(StorySpark.Kind.Gear, "Hero Cowl")))
    private fun Setup.hero() = documents.saved.value.getValue("$HOME/heroes/hero_1")
    private fun Setup.told(id: String) = documents.saved.value["$HOME/bedtime_stories/$id"]

    @Test
    fun `the server hears what the parent decided, and who is asking`() = runTest {
        val setup = home("storyProfile" to mapOf("ageBand" to "3-4", "tone" to "cozy", "pronouns" to "she", "petPronouns" to "he"), "interests" to listOf("Space"), "avatar" to "assets/avatars/super-pup.svg")
        setup.maker.begin(plan)
        val body = asked.single()
        assertEquals(listOf("3-4", "cozy", "she", "he"), listOf("ageBand", "tone", "pronouns", "petPronouns").map { body[it] })
        assertEquals(listOf("spiders", "thunder"), body["avoidTopics"])
        assertEquals(false, body["researchEnabled"])
        assertEquals(listOf<Any?>("Rex", "T-Rex", "a moon picnic", "Hero Cowl", listOf("Space")), listOf("petName", "petSpecies", "customWish", "equippedGear", "heroInterests").map { body[it] })
        assertEquals("in a puppy-ear hood and small blue cape", body["heroLook"])
        assertEquals("Bearer token of uid_parent", headers["Authorization"])
        assertEquals("TESTFAM", headers["X-Household-Code"])
    }

    @Test
    fun `four chapters make a story, with its memory and one reward`() = runTest {
        val ledger = FakeServer().apply { answer = { if (it.action == "recordActivity") mapOf("txnId" to "act_x", "txnDoc" to mapOf("delta" to mapOf("HABIT_TOKENS" to 30L))) else emptyMap<String, Any?>() } }
        val setup = home(ledger = ledger)
        var story = setup.maker.begin(plan)
        runCurrent()
        assertEquals(1, (setup.told(story.id)!!["acts"] as List<*>).size)
        assertNull(setup.hero()["storyMemory"])
        repeat(3) { story = setup.maker.next(story) }
        runCurrent()
        assertTrue(story.isDone)
        assertEquals(30L, (story.reward as Recorded.Saved).coins)
        assertEquals(StoryBlock.Kind.Whisper, story.chapters.last().blocks.last().kind)
        // Later chapters know the plan and what happened so far.
        assertNotNull(asked[1]["storyBible"])
        assertFalse("ledgerDigest" in asked[1])
        assertEquals(listOf("Sum 1", "Sum 2", "Sum 3"), asked[3]["previousChapters"])

        val saved = setup.told(story.id)!!
        assertEquals(listOf<Any?>(true, "hero_1", "dino_jungle", "Juniper's Adventure in Dinosaur Fossil Jungle"), listOf("completed", "heroId", "realmId", "title").map { saved[it] })
        assertEquals(story.id, (setup.hero()["bedtimeHistory"] as List<*>).single().asFields()!!["id"])
        val memory = setup.hero()["storyMemory"].asFields()!!
        assertEquals("Pip", (memory["recurringCharacters"] as List<*>).single().asFields()!!["name"])
        val sent = ledger.last("recordActivity").args
        assertEquals(listOf<Any?>("bedtime_story", story.id, "bedtime_story", "2026-12-25"), listOf("activityType", "activityId", "taskId", "cycleId").map { sent[it] })
        assertEquals(story, setup.maker.next(story))
        assertEquals(1, ledger.actions().count { it == "recordActivity" })
        assertEquals(story.id, setup.services.kid.storybook.saved.first().single().id)
    }

    @Test
    fun `a wish that was blocked is told to the parent and kept nowhere`() = runTest {
        events = listOf(mapOf("kind" to "wish-blocked", "reason" to "wish-filtered"))
        val setup = home()
        val story = setup.maker.begin(plan)
        runCurrent()
        assertEquals("", setup.told(story.id)!!["customWish"])
        assertEquals(listOf(mapOf("kind" to "wish-blocked", "reason" to "wish-filtered")), setup.server.last("logStorySafety").args["events"])
        setup.maker.next(story)
        assertEquals("", asked.last()["customWish"])
    }

    @Test
    fun `a chapter that didn't come leaves the story as it was`() = runTest {
        val setup = home()
        isOffline = true
        assertEquals(Reason.Offline, reasonOf { setup.maker.begin(plan) })
        isOffline = false
        runCurrent()
        assertTrue(setup.documents.saved.value.keys.none { "bedtime_stories" in it })
        val story = setup.maker.begin(plan)
        status = 500
        assertEquals(Reason.Unknown, reasonOf { setup.maker.next(story) })
        status = 429
        assertEquals(Reason.TooManyTries, reasonOf { setup.maker.next(story) })
        status = 200
        assertEquals(2, setup.maker.next(story).chapters.size)
    }

    @Test
    fun `the kid picks from their own day, and heard lessons rest`() = runTest {
        val now = START.toEpochMilli()
        val setup = home(
            "bedtimeHistory" to listOf(mapOf("moralId" to "brave_dark", "timestamp" to now - 1000)),
            "expeditionHistory" to listOf(mapOf("petName" to "Rex the T-Rex", "biomeName" to "Coral Reef", "claimedAt" to now), mapOf("biomeName" to "Old", "claimedAt" to now - 200_000_000)),
            "equippedWeapon" to "nope",
            "storyMemory" to mapOf("recurringCharacters" to listOf(mapOf("name" to "Moss", "role" to "owl"))),
        )
        fun log(id: String, title: String, hero: String = "hero_1", status: String = "pending") =
            setup.documents.put("$HOME/task_logs/$id", "heroId" to hero, "taskId" to id, "taskTitle" to title, "completedAt" to START.toString(), "timestamp" to now, "status" to status)
        log("a", "Fed the dog")
        log("b", "Not mine", hero = "hero_2")
        log("c", "Sent back", status = "rejected")
        runCurrent()
        val choices = setup.maker.choices.first()
        assertFalse(choices.lessons.any { it.id == "brave_dark" })
        assertTrue(choices.lessons.any { it.season == "winter" })
        assertEquals(listOf("Fed the dog", "Rex's Coral Reef Expedition", "Laser Toothbrush Saber"), choices.sparks.map { it.text })
        assertEquals(listOf("Moss"), choices.friends.map { it.name })
    }

    private fun act(setup: Setup, story: NewStory, chapter: Int) = (setup.told(story.id)!!["acts"] as List<*>)[chapter].asFields()!!

    @Test
    fun `pictures stay with their chapter while the story goes on`() = runTest {
        val setup = home()
        val first = setup.maker.begin(plan)
        val picture = setup.maker.paint(first, StoryScene.Journey)!!
        runCurrent()
        assertEquals(picture, act(setup, first, 0)["imageUrl"])
        val small = paintedBytes(picture)!!.let { BitmapFactory.decodeByteArray(it, 0, it.size) }
        assertEquals(listOf(768, 384), listOf(small.width, small.height))
        val second = setup.maker.next(first)
        // The big moment of the first page comes late.
        setup.maker.paint(first, StoryScene.BigMoment)
        runCurrent()
        assertEquals(picture, act(setup, second, 0)["imageUrl"])
        assertNotNull(act(setup, second, 0)["imageUrlB"])
        assertNull(act(setup, second, 1)["imageUrl"])
        assertEquals(2, second.chapters.size)
        assertNotNull(setup.services.kid.storybook.saved.first().single().chapters.first().bigPictureUrl)
        // The planned words when there are some, the chapter's own when not, and never the kid's name.
        assertEquals(listOf<Any?>("A child walks at night.", 7L, null), listOf("prompt", "seed", "chapterText").map { painted[0][it] })
        assertEquals("Words 1. More.\n\nShh", painted[1]["chapterText"])
        assertFalse(painted.any { "heroName" in it || "petName" in it })
    }

    @Test
    fun `a picture that doesn't come is no problem`() = runTest {
        val setup = home()
        val story = setup.maker.begin(plan)
        isStandIn = true
        assertNull(setup.maker.paint(story, StoryScene.Journey))
        isStandIn = false
        painting = "data:image/svg+xml;base64,AAAA"
        assertNull(setup.maker.paint(story, StoryScene.Journey))
        painting = "data:image/png;base64,AAAA"
        assertNull(setup.maker.paint(story, StoryScene.Journey))
        isOffline = true
        assertNull(setup.maker.paint(story, StoryScene.Journey))
        assertEquals(2, setup.maker.run { isOffline = false; next(story) }.chapters.size)
    }

    @Test
    fun `pictures that don't fit are left out, the words never`() {
        val story = mapOf("acts" to listOf(mapOf("text" to "one"), mapOf("text" to "two")))
        val big = "x".repeat(MAX_PICTURES_LENGTH - 10)
        val fitted = withPictures(story, mapOf((1 to StoryScene.Journey) to "late picture", (0 to StoryScene.Journey) to big, (0 to StoryScene.BigMoment) to "tiny"))
        val (one, two) = (fitted["acts"] as List<*>).map { it.asFields()!! }
        assertEquals(listOf<Any?>("one", big, "tiny"), listOf(one["text"], one["imageUrl"], one["imageUrlB"]))
        assertEquals(mapOf("text" to "two"), two)
    }

    @Test
    fun `every painting follows one picture of the kid and the pet`() = runTest {
        val setup = home()
        val story = setup.maker.begin(plan)
        setup.maker.paint(story, StoryScene.Journey)
        setup.maker.paint(story, StoryScene.BigMoment)
        assertEquals(1, looks.size)
        val followed = painted.map { (it["referenceImages"] as List<*>).single() as String }
        assertEquals(1, followed.toSet().size)
        // The upper part of a 1000 by 500 picture, at most 480 wide.
        val look = paintedBytes(followed.first())!!.let { BitmapFactory.decodeByteArray(it, 0, it.size) }
        assertEquals(listOf(480, 172), listOf(look.width, look.height))
        assertFalse("Juniper" in looks.single()["prompt"] as String)
    }

    @Test
    fun `a painting with letters in it is painted once more`() = runTest {
        val setup = home()
        val story = setup.maker.begin(plan)
        verdicts += good
        verdicts += good + ("hasLettering" to true)
        assertNotNull(setup.maker.paint(story, StoryScene.Journey))
        assertEquals(2, painted.size)
        assertTrue((painted[1]["prompt"] as String).let { it.startsWith("Pose: ") && it.endsWith("A child walks at night.") })
        assertEquals(7L + 7_919, painted[1]["seed"])
        // The second one is taken as it is.
        assertEquals(2, checks)
    }

    @Test
    fun `a look that keeps coming out wrong can be painted again or kept`() = runTest {
        val setup = home()
        val bad = good + ("hasAnimal" to false)
        repeat(3) { verdicts += bad }
        setup.maker.paint(setup.maker.begin(plan), StoryScene.Journey)
        assertEquals(3, looks.map { it["seed"] }.toSet().size)
        assertTrue(setup.maker.lookNeedsAnother.first())
        repeat(3) { verdicts += bad }
        assertTrue(setup.maker.paintLookAgain())
        assertEquals(6, looks.map { it["sessionId"] }.toSet().size)
        assertTrue(setup.maker.lookNeedsAnother.first())
        setup.maker.keepLook()
        assertFalse(setup.maker.lookNeedsAnother.first())
        isOffline = true
        assertFalse(setup.maker.paintLookAgain())
    }

    @Test
    fun `looks are still there after a restart`() {
        val file = java.io.File.createTempFile("looks", ".json")
        val look = mapOf("hero_1" to SavedLook("v1|x", "data:", 2, isGood = false))
        LooksFile(file).save(look)
        assertEquals(look, LooksFile(file).load())
        file.writeText("{broken")
        assertEquals(emptyMap<String, SavedLook>(), LooksFile(file).load())
    }
}
