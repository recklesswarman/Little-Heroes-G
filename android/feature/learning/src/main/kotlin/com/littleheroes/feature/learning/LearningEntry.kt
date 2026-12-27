package com.littleheroes.feature.learning

import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidEntry
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.feature.learning.quiz.LearningGame

/**
 * Quizzes, the Read-Along and Letter Sounds. The detail is the web's ID of a game, such as `rex_math_mountain`.
 * Anything else, such as `letters`, opens Letter Sounds.
 */
val learningEntry = KidEntry(ready = true, fullScreen = { true }) { scope, detail ->
    // The next game takes this one's place, so Back still leads to where the kid came from.
    var open by rememberSaveable { mutableStateOf(detail) }
    val game = learningGames.find { it.id == open }
    if (game == null) {
        LettersScreen(scope, onQuiz = { scope.nav.open(KidPlace(KidArea.Learning, WORD_WALL)) })
    } else {
        key(game.id) { QuizScreen(scope, game, onNext = { open = it.id }) }
    }
}

private const val WORD_WALL = "rex_word_wall"

internal val learningGames: List<LearningGame> get() = LearningGame.all

internal fun LearningGame.next(): LearningGame = learningGames[(learningGames.indexOf(this) + 1) % learningGames.size]
