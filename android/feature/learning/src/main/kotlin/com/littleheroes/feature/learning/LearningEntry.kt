package com.littleheroes.feature.learning

import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidEntry
import com.littleheroes.core.kid.KidPlace
import com.littleheroes.feature.learning.math.MathLabScreen
import com.littleheroes.feature.learning.math.MathSim
import com.littleheroes.feature.learning.math.SimScreen
import com.littleheroes.feature.learning.quiz.LearningGame
import com.littleheroes.feature.learning.spelling.SpellingArea
import com.littleheroes.feature.learning.spelling.SpellingPlace

/**
 * Quizzes, the Read-Along, Letter Sounds and the Math Lab. The detail is the web's ID of a game,
 * such as `rex_math_mountain`, or `math` or `math/number-play`, or `spelling` with its own places. Anything else, such as `letters`,
 * opens Letter Sounds.
 */
val learningEntry = KidEntry(ready = true, fullScreen = { true }) { scope, detail ->
    // The next game takes this one's place, so Back still leads to where the kid came from.
    var open by rememberSaveable { mutableStateOf(detail) }
    val game = learningGames.find { it.id == open }
    fun go(to: String) = scope.nav.open(KidPlace(KidArea.Learning, to))
    val spelling = SpellingPlace.of(open)
    val sim = MathSim.of(open?.removePrefix("$MATH/"))
    when {
        game != null -> key(game.id) { QuizScreen(scope, game, onNext = { open = it.id }) }
        spelling != null -> SpellingArea(scope, spelling)
        sim != null -> SimScreen(scope, sim, onRace = { open = NUMBER_DASH })
        open == MATH -> MathLabScreen(scope, onOpen = { go("$MATH/${it.id}") }, onRace = { go(NUMBER_DASH) })
        else -> LettersScreen(scope, onQuiz = { go(WORD_WALL) })
    }
}

private const val MATH = "math"
private const val NUMBER_DASH = "rex_number_dash"
private const val WORD_WALL = "rex_word_wall"

internal val learningGames: List<LearningGame> get() = LearningGame.all

internal fun LearningGame.next(): LearningGame = learningGames[(learningGames.indexOf(this) + 1) % learningGames.size]
