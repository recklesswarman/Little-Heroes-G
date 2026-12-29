package com.littleheroes.core.data

import com.google.firebase.functions.FirebaseFunctionsException.Code
import com.littleheroes.core.contract.SpellingGame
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

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class HouseholdSpellingTest {
    private val juniper = Kid("hero_1", "Juniper")
    private val otis = Kid("hero_2", "Otis")
    private val garden = SpellingWord("w1", "garden")
    private val week = SpellingWeek("wk1", START, listOf(garden))

    private fun word(id: Any?, text: Any?, vararg more: Pair<String, Any?>) = mapOf("id" to id, "text" to text, *more)

    private fun TestScope.setup(vararg fields: Pair<String, Any?>) =
        Setup(this).apply { documents.put("$HOME/heroes/hero_1", "name" to "Juniper", *fields) }

    private suspend fun Setup.juniper() = services.spelling.lists.first().getValue("hero_1")

    @Test
    fun `a kid without words has the usual settings, also when something odd is saved`() = runTest {
        assertEquals(KidSpelling(), setup().juniper())
        val odd = setup(
            "spelling" to mapOf(
                "settings" to mapOf("on" to "no", "roundWords" to 99L, "games" to listOf(1)),
                "week" to mapOf("words" to listOf(word("w1", "garden"))), "past" to "none",
            ),
            "spellingKnown" to 4, "spellingTests" to listOf(1),
        )
        assertEquals(KidSpelling(), odd.juniper())
    }

    @Test
    fun `words come with what the kid knows`() = runTest {
        val kid = setup(
            "spelling" to mapOf(
                "settings" to mapOf("on" to true, "roundWords" to 7L, "pastWeeks" to false, "newWordsReminder" to false, "games" to mapOf("hear" to false, "pick" to true)),
                "week" to mapOf(
                    "id" to "wk2", "startedAt" to 2_000L,
                    "words" to listOf(word("w1", "garden"), word("w2", "their", "hint" to "It is their house."), word("w3", "bridge"), word("w4", "planet"), word("w5", "Garden"), word("w6", "<b>"), 7),
                ),
                "past" to listOf(
                    mapOf("id" to "wk1", "startedAt" to 1_000L, "words" to listOf(word("w0", "rocket"))),
                    mapOf("id" to "wk2", "words" to listOf(word("w9", "twice"))), mapOf("id" to "wk0", "words" to emptyList<Any>()),
                ),
            ),
            "spellingKnown" to mapOf(
                "w1" to mapOf("m" to 85L, "a" to 2L, "c" to 2L, "s" to 2L), "w2" to mapOf("m" to 75L, "a" to 1L, "c" to 1L, "s" to 1L),
                "w3" to mapOf("m" to 25L, "a" to 1L, "ms" to 1L), "gone" to mapOf("m" to 85L, "a" to 2L),
            ),
        ).juniper()
        assertEquals(listOf("garden", "their", "bridge", "planet"), kid.words.map { it.text })
        assertEquals(listOf(WordState.Knows, WordState.GettingThere, WordState.NeedsPractice, WordState.New), kid.words.map { it.state })
        assertEquals("It is their house.", kid.words[1].hint)
        assertEquals(1, kid.week?.known)
        assertEquals(listOf("bridge"), kid.week?.tricky?.map { it.text })
        assertEquals(listOf("wk1"), kid.past.map { it.id })
        assertEquals(
            SpellingSettings(true, setOf(SpellingGame.Missing, SpellingGame.Mix, SpellingGame.Cover, SpellingGame.Pick, SpellingGame.Test), 7, pastWeeks = false, newWordsReminder = false),
            kid.settings,
        )
    }

    @Test
    fun `tests are newest first, and what the kid wrote is only text`() = runTest {
        fun answer(text: Any?, wrote: Any?) = mapOf("id" to "w1", "text" to text, "wrote" to wrote)
        val tests = setup(
            "spellingTests" to mapOf(
                "t1" to mapOf("at" to 1_000L, "weekId" to "wk1", "answers" to listOf(answer("garden", "GARDEN"))),
                "t2" to mapOf("at" to 2_000L, "weekId" to "wk1", "answers" to listOf(answer("don't", "don\u2019t"), answer("bridge", "x".repeat(90)), answer("planet", null), answer(3, "a"))),
                "t3" to mapOf("weekId" to "wk1", "answers" to listOf(answer("garden", "garden"))), "t4" to mapOf("at" to 3_000L),
            ),
        ).juniper().tests
        assertEquals(listOf("t2", "t1"), tests.map { it.id })
        assertEquals(1, tests[0].right)
        assertEquals(listOf("don\u2019t", "x".repeat(24), ""), tests[0].answers.map { it.wrote })
        assertTrue(tests[1].answers.single().isRight)
    }

    @Test
    fun `a change waits for the PIN and says whose words it changes`() = runTest {
        val setup = setup()
        setup.serverUnlocksWith1234()
        val job = backgroundScope.launch { setup.services.spelling.addWords(listOf(juniper, otis), listOf("garden")) }
        runCurrent()
        assertTrue(setup.server.actions().isEmpty())
        assertEquals(listOf(WaitingTask(ParentTask.ChangeSpelling, "Juniper, Otis")), setup.services.unlock.waitingTasks.value)
        setup.services.unlock.unlockWithPin("1234")
        job.join()
        assertEquals(listOf("hero_1", "hero_2"), setup.server.last("saveSpelling").args["heroIds"])
    }

    @Test
    fun `each change is sent by itself, and only through the server`() = runTest {
        val setup = setup().unlocked()
        val before = setup.documents.saved.value
        suspend fun sent(change: suspend SpellingRepository.() -> Unit): Fields {
            setup.services.spelling.change()
            return setup.server.last("saveSpelling").args - "deviceId"
        }
        fun op(op: String, vararg more: Pair<String, Any>): Fields = mapOf("op" to op, "heroId" to "hero_1", *more)
        assertEquals(mapOf("op" to "addWords", "heroIds" to listOf("hero_1"), "words" to listOf("garden", "bridge")), sent { addWords(listOf(juniper), listOf("garden", "bridge")) })
        assertEquals(op("changeWord", "weekId" to "wk1", "wordId" to "w1", "text" to "gardens", "hint" to ""), sent { changeWord(juniper, week, garden, "gardens", "") })
        assertEquals(op("removeWord", "weekId" to "wk1", "wordId" to "w1"), sent { removeWord(juniper, week, garden) })
        assertEquals(op("startNewWeek", "weekId" to "wk1", "keepTricky" to true), sent { startNewWeek(juniper, week, true) })
        assertEquals(op("restoreWeek", "weekId" to "wk1"), sent { useAgain(juniper, week) })
        assertEquals(op("deleteWeek", "weekId" to "wk1"), sent { deleteWeek(juniper, week) })
        assertEquals(op("copyTo", "toHeroId" to "hero_2", "replace" to false), sent { copyWords(juniper, otis, false) })
        assertEquals(op("settings", "settings" to mapOf("on" to false)), sent { setOn(juniper, false) })
        assertEquals(op("settings", "settings" to mapOf("games" to mapOf("pick" to true))), sent { setGame(juniper, SpellingGame.Pick, true) })
        assertEquals(op("settings", "settings" to mapOf("roundWords" to 6)), sent { setRoundWords(juniper, 6) })
        assertEquals(op("settings", "settings" to mapOf("pastWeeks" to false)), sent { setPastWeeks(juniper, false) })
        assertEquals(op("settings", "settings" to mapOf("newWordsReminder" to false)), sent { setNewWordsReminder(juniper, false) })
        assertEquals(before, setup.documents.saved.value)
    }

    @Test
    fun `a full list is told apart from other refusals`() = runTest {
        suspend fun full(message: String): Boolean {
            val setup = setup().unlocked { throw refusal(Code.FAILED_PRECONDITION, message) }
            return try {
                setup.services.spelling.addWords(listOf(juniper), listOf("garden"))
                error("It should be refused")
            } catch (e: HeroException) {
                e.isSpellingListFull
            }
        }
        assertTrue(full("A week has at most 20 words"))
        assertFalse(full("There are no words to copy"))
    }

    private fun TestScope.juniperSpells(known: Fields = emptyMap()): Setup {
        val documents = FakeDocuments().apply {
            put("$HOME/heroes/hero_1", "name" to "Juniper", "spelling" to mapOf("week" to mapOf("id" to "wk1", "startedAt" to 1_000L, "words" to listOf(word("w1", "garden"), word("w2", "bridge")))), "spellingKnown" to known)
        }
        return Setup(this, documents, device = FakeDevice().apply { kidId = "hero_1" }).apply {
            server.answer = { mapOf("alreadyDone" to false, "txnDoc" to mapOf("delta" to mapOf("HABIT_TOKENS" to 25L, "HERO_XP" to 20L))) }
            backgroundScope.launch { services.kid.spelling.mine.collect {} }
            runCurrent()
        }
    }

    @Test
    fun `an answer moves only that word, from what is saved now`() = runTest {
        val setup = juniperSpells(known = mapOf("w2" to mapOf("m" to 75L, "a" to 1L, "c" to 1L, "s" to 1L)))
        val spelling = setup.services.kid.spelling
        val words = spelling.mine.first().words
        spelling.answered(words[0], firstTry = false)
        runCurrent()
        spelling.answered(words[1], firstTry = true)
        runCurrent()
        assertEquals(listOf(WordState.NeedsPractice, WordState.Knows), spelling.mine.first().words.map { it.state })
    }

    @Test
    fun `a practice test is kept for the parent and counts for each word`() = runTest {
        val setup = juniperSpells()
        val spelling = setup.services.kid.spelling
        val week = spelling.mine.first().week!!
        spelling.tested(week, week.words.reversed(), listOf("brige", "garden"))
        runCurrent()
        val saved = spelling.mine.first()
        assertEquals(listOf(SpellingAnswer("bridge", "brige"), SpellingAnswer("garden", "garden")), saved.tests.single().answers)
        assertEquals(1, saved.tests.single().right)
        assertEquals(listOf(WordState.GettingThere, WordState.NeedsPractice), saved.words.map { it.state })
        spelling.tested(week, week.words, listOf("garden", "bridge"))
        runCurrent()
        assertEquals("each test is its own", 2, spelling.mine.first().tests.size)
    }

    @Test
    fun `a round pays like the other learning games, once`() = runTest {
        val setup = juniperSpells()
        val round = LearningRound("spelling_hear", "world_quiz_spelling_hear", "Hear and Spell", "r1", right = 4, questions = 5)
        assertEquals(Earned(coins = 25, heroXp = 20), setup.services.kid.spelling.finish(round))
        setup.services.kid.spelling.finish(round)
        val sent = setup.server.calls.filter { it.action == "recordActivity" }.map { it.args }
        assertEquals(listOf("world_map", "world_quiz_spelling_hear", "quiz_r1"), listOf("activityType", "activityId", "cycleId").map { sent[0][it] })
        assertEquals("the same ID, so the server pays once", sent[0]["cycleId"], sent[1]["cycleId"])
    }
}
