package com.littleheroes.core.data

import com.google.firebase.functions.FirebaseFunctionsException.Code
import com.littleheroes.core.contract.LearningLevel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.Duration
import java.time.Instant

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class HouseholdLearningTest {
    private val round = LearningRound("number_galaxy", "world_quiz_number_galaxy", "Number Galaxy", "r1", right = 11, questions = 12)

    private fun TestScope.juniperLearns(progress: Fields? = null, settings: Fields = emptyMap(), hero: Fields = emptyMap()): Setup {
        val documents = FakeDocuments().apply {
            put(HOME, "code" to "TESTFAM", "gameProgress" to mapOf("hero_2" to mapOf("x" to 1L)) + (progress?.let { mapOf("hero_1" to it) } ?: emptyMap()), "parentSettings" to settings)
            saved.value += "$HOME/heroes/hero_1" to mapOf("name" to "Juniper") + hero
        }
        return Setup(this, documents, device = FakeDevice().apply { kidId = "hero_1" }).apply {
            server.answer = { mapOf("alreadyDone" to false, "txnDoc" to mapOf("delta" to mapOf("HABIT_TOKENS" to 25L, "HERO_XP" to 20L))) }
            // A page is open, or nothing is loaded.
            backgroundScope.launch { services.kid.learning.learner.collect {} }
            runCurrent()
        }
    }

    private val Setup.progress get() = documents.saved.value.getValue(HOME)["gameProgress"].asFields()!!
    private val Setup.juniper get() = progress["hero_1"].asFields()!!
    private val Setup.learning get() = services.kid.learning

    @Test
    fun `an answer moves the skill as on the web`() {
        val first = Skill().after(firstTry = true, now = START)
        assertEquals(Skill(75, tries = 1, right = 1, streak = 1, reviewDays = 1.0, reviewAt = START + Duration.ofDays(1)), first)
        val second = first.after(firstTry = true, now = START)
        assertEquals(85, second.mastery)
        assertEquals(2.0, second.reviewDays, 0.0)
        val missed = second.after(firstTry = false, now = START)
        assertEquals(Skill(61, tries = 3, right = 2, misses = 1, streak = 0, reviewDays = 0.25, reviewAt = START + Duration.ofHours(6)), missed)
        assertTrue(missed.needsWork)
        assertEquals(25, Skill().after(firstTry = false, now = START).mastery)
        assertTrue(first.isDue(START + Duration.ofDays(2)) && !first.isDue(START))
    }

    @Test
    fun `answers are saved for this kid only, also when a skill's name has dots`() = runTest {
        val setup = juniperLearns()
        setup.learning.answered("RF.K.1.d", firstTry = true)
        runCurrent()
        setup.learning.answered("RF.K.3.a", firstTry = false)
        runCurrent()
        assertEquals(mapOf("x" to 1L), setup.progress["hero_2"])
        val skills = setup.juniper["skills"].asFields()!!
        assertEquals(setOf("RF.K.1.d", "RF.K.3.a"), skills.keys)
        assertEquals(75, skills["RF.K.1.d"].asFields().toSkill().mastery)
        assertEquals(setOf("RF.K.1.d", "RF.K.3.a"), setup.learning.learner.first().skills.keys)
    }

    @Test
    fun `the level moves up from what a parent set, and only when that is allowed`() = runTest {
        val setup = juniperLearns(hero = mapOf("gameDifficulty" to "medium"))
        setup.learning.levelMoved(SkillArea.Math, LearningLevel.Hard)
        runCurrent()
        val levels = setup.learning.learner.first().levels
        assertEquals(listOf(LearningLevel.Hard, LearningLevel.Medium), listOf(levels[SkillArea.Math], levels[SkillArea.Reading]))
        assertEquals("hard", setup.juniper["tiers"].asFields()!!["math"])

        val moved = mapOf("tiers" to mapOf("math" to "easy", "reading" to "hard"))
        assertEquals("not below the parent's", LearningLevel.Medium, learnerOf(mapOf("gameDifficulty" to "medium"), moved, null).levels[SkillArea.Math])
        val fixed = learnerOf(mapOf("gameDifficulty" to "medium"), moved + ("autoAdaptive" to false), null)
        assertFalse(fixed.adapts)
        assertEquals(LearningLevel.Medium, fixed.levels[SkillArea.Reading])
        assertEquals(LearningLevel.Easy, learnerOf(mapOf("gameDifficulty" to "hard", "readingLevel" to "pre_reader"), emptyMap(), null).levels[SkillArea.Reading])
    }

    @Test
    fun `a letter is known once it was heard, but listening alone teaches little`() = runTest {
        val setup = juniperLearns()
        repeat(9) {
            setup.learning.heardLetter("M")
            runCurrent()
        }
        val learner = setup.learning.learner.first()
        assertEquals(setOf("M"), learner.letters)
        assertEquals(20, learner.skills.getValue("RF.K.3.a").mastery)
        assertEquals(0, learner.skills.getValue("RF.K.3.a").tries)
        assertEquals(9L, setup.juniper["labs"].asFields()!!["letters"].asFields()!!["M"])
    }

    @Test
    fun `a math game counts, and playing around teaches little`() = runTest {
        val setup = juniperLearns()
        repeat(5) {
            setup.learning.openedMathGame("make-a-ten", listOf("K.OA.A.4"))
            runCurrent()
        }
        assertEquals(5L, setup.juniper["labs"].asFields()!!["mathSims"].asFields()!!["make-a-ten"].asFields()!!["count"])
        assertEquals(20, setup.learning.learner.first().skills.getValue("K.OA.A.4").mastery)
    }

    @Test
    fun `a round is paid, and its stars are kept once`() = runTest {
        val setup = juniperLearns()
        assertEquals(Earned(coins = 25, heroXp = 20), setup.learning.finish(round))
        setup.learning.finish(round)
        runCurrent()
        val sent = setup.server.calls.filter { it.action == "recordActivity" }.map { it.args }
        assertEquals(listOf("world_map", "world_quiz_number_galaxy", "quiz_r1"), listOf("activityType", "activityId", "cycleId").map { sent[0][it] })
        assertEquals("the same ID, so the server pays once", sent[0]["cycleId"], sent[1]["cycleId"])
        val game = setup.juniper["games"].asFields()!!["number_galaxy"].asFields()!!
        assertEquals(listOf(3L, 1L, 11L, 12L), listOf("stars", "completedCount", "highScore", "lastMaxScore").map { game[it] })
        assertEquals(mapOf("number_galaxy" to 3), setup.learning.learner.first().stars)
        assertEquals(setOf("number_galaxy"), setup.documents.saved.value.getValue("$HOME/heroes/hero_1")["gameMasteryMap"].asFields()!!.keys)
        assertEquals(listOf(3, 2, 1), listOf(starsFor(9, 10), starsFor(6, 10), starsFor(5, 10)))
    }

    @Test
    fun `after the day's last paid round it pays nothing`() = runTest {
        val setup = juniperLearns()
        setup.server.answer = { throw refusal(Code.FAILED_PRECONDITION, "daily cap reached for world_map (20/day)") }
        assertEquals(Earned(), setup.learning.finish(round))
        setup.server.answer = { throw refusal(Code.FAILED_PRECONDITION, "wallet is archived") }
        assertEquals(Reason.Refused, reasonOf { setup.learning.finish(round.copy(roundId = "r2")) })
    }

    @Test
    fun `without a connection the round waits on the tablet`() = runTest {
        val setup = juniperLearns()
        setup.server.answer = { throw refusal(Code.UNAVAILABLE, "offline") }
        assertEquals(Earned(onItsWay = true), setup.learning.finish(round))
    }

    @Test
    fun `blocked topics come from both of the parent's lists`() = runTest {
        val setup = juniperLearns(settings = mapOf("storyControls" to mapOf("avoidTopics" to listOf("Spiders")), "restrictedTopics" to listOf("ghosts")))
        assertEquals(listOf("spiders", "ghosts"), setup.learning.learner.first().blockedTopics)
    }

    @Test
    fun `nothing is written over progress that hasn't loaded`() = runTest {
        val documents = FakeDocuments().apply {
            put("$HOME/heroes/hero_1", "name" to "Juniper")
            put(HOME, "gameProgress" to mapOf("hero_1" to mapOf("skills" to mapOf("A" to mapOf("m" to 90L)))))
        }
        val setup = Setup(this, documents, device = FakeDevice().apply { kidId = "hero_1" })
        val learning = setup.services.kid.learning
        runCurrent()
        learning.answered("B", firstTry = true)
        runCurrent()
        assertEquals(setOf("A"), setup.juniper["skills"].asFields()!!.keys)
    }

    @Test
    fun `odd numbers from the web don't break a skill`() {
        val skill = mapOf("m" to 140L, "a" to -2L, "iv" to 0.0, "nr" to 0L).toSkill()
        assertEquals(Skill(mastery = 100, reviewDays = 0.25), skill)
        assertEquals(Skill(), (null as Fields?).toSkill())
        assertEquals(Instant.ofEpochMilli(5), mapOf("nr" to 5L).toSkill().reviewAt)
    }
}
