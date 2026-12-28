package com.littleheroes.feature.learning

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.Earned
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.KidServices
import com.littleheroes.core.data.LearningRound
import com.littleheroes.feature.learning.quiz.Asked
import com.littleheroes.feature.learning.quiz.LearningGame
import com.littleheroes.feature.learning.quiz.Quiz
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import java.time.Instant
import java.util.UUID

internal sealed interface QuizState {
    data object Loading : QuizState

    data class Asking(
        val asked: Asked,
        val at: Int,
        val total: Int,
        val wrong: Set<Int> = emptySet(),
        val isAnswered: Boolean = false,
    ) : QuizState

    data object Paying : QuizState

    /** The pay was refused. Trying again can't pay twice. */
    data object NotPaid : QuizState
    data class Done(val round: LearningRound, val earned: Earned) : QuizState
}

internal class QuizViewModel(
    private val game: LearningGame,
    private val pet: String,
    private val services: KidServices,
    private val now: () -> Instant = Instant::now,
    private val newQuiz: (LearningGame) -> Quiz? = { null },
) : ViewModel() {
    var state by mutableStateOf<QuizState>(QuizState.Loading)
        private set
    private var quiz: Quiz? = null
    private var roundId = ""

    init {
        start()
    }

    fun start() {
        state = QuizState.Loading
        viewModelScope.launch {
            val learner = services.learning.learner.first()
            quiz = newQuiz(game) ?: Quiz(game, learner, pet, now(), QUESTIONS)
            roundId = UUID.randomUUID().toString()
            show()
        }
    }

    private fun show() {
        val quiz = quiz ?: return
        state = QuizState.Asking(quiz.now, quiz.at, quiz.queue.size, quiz.wrong, quiz.isAnswered)
    }

    fun answer(answer: Int) {
        val quiz = quiz ?: return
        val asked = quiz.now
        val result = quiz.answer(answer) ?: return
        // A second try that is right says nothing new: the miss is already counted.
        if (!result.isRight || result.firstTry) services.learning.answered(asked.skill, firstTry = result.isRight)
        result.movedTo?.let { services.learning.levelMoved(game.area, it) }
        show()
        if (!result.isRight) return
        viewModelScope.launch {
            delay(CHEER_MS)
            goOn()
        }
    }

    /** The Read-Along: a try that wasn't right yet. */
    fun misread() {
        val quiz = quiz ?: return
        val asked = quiz.now
        val result = quiz.missed()
        services.learning.answered(asked.skill, firstTry = false)
        result.movedTo?.let { services.learning.levelMoved(game.area, it) }
        show()
    }

    /** The Read-Along: read well. The kid goes on with [goOn]. */
    fun readWell() {
        val quiz = quiz ?: return
        val asked = quiz.now
        val result = quiz.passed()
        if (result.firstTry) services.learning.answered(asked.skill, firstTry = true)
        result.movedTo?.let { services.learning.levelMoved(game.area, it) }
        show()
    }

    fun goOn() {
        val quiz = quiz ?: return
        if (!quiz.isAnswered) return
        if (quiz.next()) show() else pay()
    }

    fun pay() {
        val quiz = quiz ?: return
        val round = LearningRound(game.id, "${if (game.readsAloud) "world_read_along" else "world_quiz"}_${game.id}", game.titleFor(pet), roundId, quiz.right, quiz.questions)
        state = QuizState.Paying
        viewModelScope.launch {
            state = try {
                QuizState.Done(round, services.learning.finish(round))
            } catch (_: HeroException) {
                QuizState.NotPaid
            }
        }
    }

    internal companion object {
        /** Every question of the level, as on the web. */
        const val QUESTIONS = Int.MAX_VALUE
        const val CHEER_MS = 1_100L
    }
}
