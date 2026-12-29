package com.littleheroes.feature.learning.spelling

import com.littleheroes.core.contract.EnglishWords
import com.littleheroes.core.contract.SpellingGame
import com.littleheroes.core.data.Skill
import com.littleheroes.core.data.SpellingWord
import java.time.Instant
import kotlin.random.Random
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The letters, the wrong answers and the order of a round, without a screen. */
class SpellingWordsTest {
    private val now = Instant.parse("2026-12-25T18:00:00Z")
    private var ids = 0
    private fun word(text: String, skill: Skill = Skill()) = SpellingWord("w${++ids}", text, skill = skill)
    private val realWords: RealWords = { EnglishWords.among(it) }
    private fun puzzles(vararg words: SpellingWord) = runBlocking { Puzzles.of(words.toList(), realWords) }

    @Test
    fun kidsNeverTypeMarksAccentsOrCapitals() {
        assertEquals(listOf("d", "o", "n", "t"), lettersOf("don't").map { it.key })
        assertEquals("'", lettersOf("don't").last().markBefore)
        assertEquals("don't", written("don't", listOf("d", "o", "n", "t")))
        assertEquals("Anaïs", written("Anaïs", "anais".map { it.toString() }))
        assertEquals("don'd", written("don't", listOf("d", "o", "n", "d")))
        assertEquals("mother-in-law", written("mother-in-law", "motherinlaw".map { it.toString() }))
        assertEquals(2, rightFromStart("friend", listOf("f", "r", "e", "i")))
        assertEquals(6, rightFromStart("friend", "friends".map { it.toString() }))
        assertEquals(listOf("ø"), extraKeys(listOf("smørrebrød", "café", "don't")))
    }

    @Test
    fun aMissingLetterIsTheTrickyOne() {
        assertEquals(setOf(2, 3), missingLetters("little").take(2).map { it.at }.toSet())
        assertEquals("the first letter comes last", 0, missingLetters("friend").last().at)
        assertTrue("a capital stays one", missingLetters("Otis").last().wrong.all { it == it.uppercase() })
        assertTrue(missingLetters("a").isEmpty())
    }

    @Test
    fun noWrongAnswerIsARealWord() {
        val words = listOf("because", "friend", "they", "could", "night", "said", "their", "school", "happy", "cat", "don't").map { word(it) }
        val all = puzzles(*words.toTypedArray())
        for (word in words) repeat(20) { seed ->
            if (all.canPlay(SpellingGame.Pick, word)) {
                val wrong = all.wrong(word, Random(seed))
                assertEquals(2, wrong.distinct().size)
                assertTrue("$wrong for ${word.text}", EnglishWords.among(wrong.toSet()).isEmpty() && word.text !in wrong)
                assertTrue(wrong.all { it.first() == word.text.first() })
            }
            if (all.canPlay(SpellingGame.Missing, word)) {
                val gone = all.missing(word, Random(seed))
                assertEquals(2, gone.wrong.distinct().size)
                val letters = lettersOf(word.text).map { it.key }
                val made = gone.wrong.map { letters.toMutableList().apply { this[gone.at] = it }.joinToString("") }
                assertTrue("$made for ${word.text}", EnglishWords.among(made.toSet()).isEmpty())
            }
        }
        assertTrue(words.first().let { all.canPlay(SpellingGame.Pick, it) && all.canPlay(SpellingGame.Missing, it) })
    }

    @Test
    fun aWordOfTheListIsNeverAWrongAnswerForAnother() {
        // Not a real word, but here it is one of the kid's own.
        val juniper = word("juniper")
        val all = puzzles(juniper, word("juinper"))
        repeat(20) { assertFalse("juinper" in all.wrong(juniper, Random(it))) }
    }

    @Test
    fun aWordOfOneLetterHasNothingToMixOrToMiss() {
        val a = word("a")
        val all = puzzles(a)
        assertEquals(listOf(SpellingGame.Hear, SpellingGame.Cover, SpellingGame.Test), SpellingGame.entries.filter { all.canPlay(it, a) })
        val same = word("aa")
        assertFalse(puzzles(same).canPlay(SpellingGame.Mix, same))
    }

    @Test
    fun theWordsThatNeedItMostComeFirst() {
        val words = listOf(
            word("night", Skill(mastery = 90, tries = 3, right = 3, streak = 3)), word("again"), word("because", Skill(mastery = 25, tries = 1, misses = 1)),
        )
        val round = SpellingRound.of(SpellingGame.Hear, words, 5, now, Random(1))
        assertEquals(listOf("because", "again", "night", "because", "again"), round.turns.map { it.word.text })
        assertEquals("only the first time counts for the skill", listOf(true, true, true, false, false), round.turns.map { it.isNew })
        val test = SpellingRound.of(SpellingGame.Test, words, 5, now, Random(1))
        test.finished(firstTry = false)
        assertEquals("a test asks each word once", 3, test.total)
        assertEquals(0, SpellingRound.of(SpellingGame.Hear, emptyList(), 5, now, Random(1)).total)
    }

    @Test
    fun aMissedWordComesBackOnceAndTwoAtMost() {
        val round = SpellingRound(listOf("one", "two", "three", "four").map { Turn(word(it)) })
        repeat(3) {
            round.finished(firstTry = false)
            round.next()
        }
        round.finished(firstTry = true)
        assertEquals(6, round.total)
        assertTrue(round.next() && round.now.isBack)
        assertEquals("one", round.now.word.text)
        round.finished(firstTry = false)
        round.next()
        round.finished(firstTry = true)
        assertFalse(round.next())
        assertEquals("what came back doesn't count", 1 to 4, round.right to round.questions)
        assertEquals(listOf("one", "two", "three"), round.toPractice.map { it.text })
    }
}
