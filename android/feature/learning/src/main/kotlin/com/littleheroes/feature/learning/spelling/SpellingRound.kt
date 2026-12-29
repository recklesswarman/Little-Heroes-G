package com.littleheroes.feature.learning.spelling

import com.littleheroes.core.contract.SpellingGame
import com.littleheroes.core.data.SpellingWord
import com.littleheroes.core.data.WordState
import java.time.Instant
import kotlin.random.Random

/** One turn of a round. */
internal class Turn(
    val word: SpellingWord,
    /** It went wrong earlier in this round, and comes back once. This turn doesn't count. */
    val isBack: Boolean = false,
    /** The first time in this round. Only then does it say something about how well the kid knows the word. */
    val isNew: Boolean = true,
)

/** The words of one round, and how it went. */
internal class SpellingRound(val turns: List<Turn>, private val comesBack: Boolean = true) {
    private val queue = turns.toMutableList()
    private val missed = mutableListOf<SpellingWord>()

    var at = 0
        private set
    val now: Turn get() = queue[at]
    val total: Int get() = queue.size

    /** Right the first time. */
    var right = 0
        private set
    val questions: Int get() = turns.size
    val toPractice: List<SpellingWord> get() = missed.distinctBy { it.id }

    /** The turn is over. A word that went wrong comes back at the end, for at most [MAX_BACK] words. */
    fun finished(firstTry: Boolean) {
        val turn = now
        if (turn.isBack) return
        if (firstTry) {
            right++
            return
        }
        missed += turn.word
        if (comesBack && queue.count { it.isBack } < MAX_BACK && queue.none { it.isBack && it.word.id == turn.word.id }) queue += Turn(turn.word, isBack = true, isNew = false)
    }

    /** False when that was the last one. */
    fun next(): Boolean {
        if (at == queue.lastIndex) return false
        at++
        return true
    }

    companion object {
        const val MAX_BACK = 2

        /** [size] words that need it most come first. A short list goes around until the round is full. */
        fun of(game: SpellingGame, words: List<SpellingWord>, size: Int, now: Instant, random: Random): SpellingRound {
            if (game == SpellingGame.Test) return SpellingRound(words.shuffled(random).map { Turn(it) }, comesBack = false)
            val order = words.shuffled(random).sortedBy { it.need(now) }.take(size)
            return SpellingRound(List(if (order.isEmpty()) 0 else size) { i -> Turn(order[i % order.size], isNew = i < order.size) })
        }

        private fun SpellingWord.need(now: Instant) = when {
            state == WordState.NeedsPractice -> 0
            skill.isDue(now) -> 1
            state == WordState.New -> 2
            state == WordState.GettingThere -> 3
            else -> 4
        }
    }
}
