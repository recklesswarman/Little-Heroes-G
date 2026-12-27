package com.littleheroes.feature.learning.quiz

import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.data.Learner
import com.littleheroes.core.data.Skill
import com.littleheroes.core.data.SkillArea
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import kotlin.random.Random

class QuizTest {
    private val now = Instant.parse("2026-12-25T18:00:00Z")
    private val rocket = LearningGame.of("rex_reading_rocket")!!

    private fun learner(level: LearningLevel = LearningLevel.Medium, adapts: Boolean = true, skills: Map<String, Skill> = emptyMap(), blocked: List<String> = emptyList()) =
        Learner(SkillArea.entries.associateWith { level }, adapts, skills, blockedTopics = blocked)

    private fun quiz(learner: Learner = learner(), game: LearningGame = rocket, count: Int = 6) = Quiz(game, learner, "Rex", now, count, Random(3))

    private fun Quiz.right() = answer(now.question.right)!!
    private fun Quiz.wrong() = answer(now.question.answers.indices.first { it != now.question.right && it !in wrong })!!

    @Test
    fun `every game of the web can be asked at every level`() {
        assertEquals(12, LearningGame.all.size)
        LearningGame.all.forEach { game ->
            LearningLevel.entries.forEach { level ->
                val questions = game.questionsFor(level, emptyList(), "Rex")
                assertTrue(questions.size >= 12)
                questions.forEach { question ->
                    assertFalse(question.toString(), "{{" in question.toString())
                    if (!game.readsAloud) assertTrue(question.text, question.right in question.answers.indices)
                }
            }
        }
        assertEquals("Rex's Reading Rocket", rocket.titleFor("Rex"))
        assertEquals("Cosmos' Reading Rocket", rocket.titleFor("Cosmos"))
    }

    @Test
    fun `games train the web's areas`() {
        fun area(id: String) = LearningGame.of(id)!!.area
        assertEquals(SkillArea.Math, area("shape_kingdom"))
        assertEquals(SkillArea.Reading, area("rex_word_wall"))
        assertEquals(SkillArea.Other, area("emotion_safari"))
    }

    @Test
    fun `a round without mistakes`() {
        val quiz = quiz(learner(adapts = false))
        repeat(5) {
            assertTrue(quiz.right().firstTry)
            assertNull("no second answer", quiz.answer(0))
            assertTrue(quiz.next())
        }
        quiz.right()
        assertFalse(quiz.next())
        assertEquals(6 to 6, quiz.right to quiz.questions)
    }

    @Test
    fun `a missed question comes back once and doesn't count as right`() {
        val quiz = quiz(learner(adapts = false))
        val missed = quiz.now.question
        quiz.wrong()
        quiz.wrong()
        assertEquals(2, quiz.wrong.size)
        assertFalse(quiz.right().firstTry)
        assertEquals(7, quiz.queue.size)
        assertEquals(Asked(missed, LearningLevel.Medium, rocket.skillOf(missed), Turn.Again), quiz.queue[3])
        repeat(3) { quiz.next(); if (it < 2) quiz.right() }
        quiz.wrong()
        assertEquals("only once", 7, quiz.queue.size)
        assertEquals(2, quiz.right)
        assertEquals(6, quiz.questions)
    }

    @Test
    fun `three in a row bring a harder question`() {
        val quiz = quiz()
        repeat(2) { assertNull(quiz.right().movedTo); quiz.next() }
        assertEquals(LearningLevel.Hard, quiz.right().movedTo)
        quiz.next()
        assertEquals(Turn.Challenge to LearningLevel.Hard, quiz.now.turn to quiz.now.level)
        assertEquals("not longer", 6, quiz.queue.size)
    }

    @Test
    fun `two misses of one skill bring an easier question`() {
        val quiz = quiz()
        assertNull(quiz.wrong().movedTo)
        assertEquals(LearningLevel.Easy, quiz.wrong().movedTo)
        quiz.right()
        quiz.next()
        assertEquals(Turn.WarmUp to LearningLevel.Easy, quiz.now.turn to quiz.now.level)
    }

    @Test
    fun `the level stays when a parent turned that off`() {
        val quiz = quiz(learner(adapts = false))
        repeat(2) { assertNull(quiz.wrong().movedTo) }
        assertEquals(LearningLevel.Medium, quiz.level)
    }

    @Test
    fun `hard skills come first and known ones last`() {
        val all = rocket.questionsFor(LearningLevel.Medium, emptyList(), "Rex").map(rocket::skillOf).distinct()
        val known = Skill(mastery = 95, tries = 5, right = 5, streak = 5, reviewAt = now.plusSeconds(99_999))
        val skills = all.associateWith { known } + (all[1] to Skill(mastery = 30, tries = 2, misses = 2))
        val asked = quiz(learner(skills = skills), count = 5).queue
        assertEquals(all[1], asked.first().skill)
        assertEquals(5, asked.distinct().size)
        val fresh = quiz(learner(skills = mapOf(all[0] to known)), count = 5).queue
        assertEquals("one in five is known", 1, fresh.count { it.skill == all[0] })
    }

    @Test
    fun `blocked topics never come up, whatever is left`() {
        LearningGame.all.forEach { game ->
            LearningLevel.entries.forEach { level ->
                val asked = game.questionsFor(level, listOf("animals", "dinosaurs"), "Rex")
                assertTrue(asked.isNotEmpty())
                listOf("duck", "lion", "🐶", "dino").forEach { word -> assertTrue("$word in ${game.id}", asked.none { word in it.words }) }
            }
        }
        // Even something that is in every question leaves a round to play.
        assertTrue(rocket.questionsFor(LearningLevel.Easy, listOf("which", "find", "the", "rhyme"), "Rex").isNotEmpty())
    }

    @Test
    fun `the letter check goes round the alphabet`() {
        assertEquals(26, LetterSound.all.size)
        repeat(60) { i ->
            val check = LetterCheck(i)
            assertEquals(3, check.answers.distinct().size)
            assertTrue(check.target in check.answers)
        }
        assertEquals("A", LetterCheck(26).target.letter)
        assertEquals(listOf("RF.K.3.a", "RF.K.1.d"), listOf(LetterCheck(0).skill, LetterCheck(1).skill))
    }
}
