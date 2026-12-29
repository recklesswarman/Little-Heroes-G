package com.littleheroes.core.testing

import com.littleheroes.core.data.Earned
import com.littleheroes.core.data.KidSpelling
import com.littleheroes.core.data.LearningRound
import com.littleheroes.core.data.Player
import com.littleheroes.core.data.SpellingPractice
import com.littleheroes.core.data.SpellingWeek
import com.littleheroes.core.data.SpellingWord
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine

/** The kid who plays practices the words of [lists]. It writes down what was answered, and leaves the words as they are. */
class FakeSpellingPractice(private val kid: FakeKidServices, lists: Flow<Map<String, KidSpelling>>, private val record: (String) -> Unit) : SpellingPractice {
    override val mine = combine(lists, kid.players.player) { all, player -> all[(player as? Player.Playing)?.kid?.id] ?: KidSpelling() }

    override fun answered(word: SpellingWord, firstTry: Boolean) = record("answered ${word.text} $firstTry")

    override fun tested(week: SpellingWeek, words: List<SpellingWord>, wrote: List<String>) = record("tested ${week.id} ${words.map { it.text }} $wrote")

    override suspend fun finish(round: LearningRound): Earned = kid.learning.finish(round)
}
