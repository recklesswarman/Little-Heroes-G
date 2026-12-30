package com.littleheroes.feature.learning

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.LearningRepository
import com.littleheroes.feature.learning.quiz.LetterCheck
import com.littleheroes.feature.learning.quiz.LetterSound
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn

internal class LettersViewModel(private val learning: LearningRepository) : ViewModel() {
    val known: StateFlow<Set<String>> = learning.learner.map { it.letters }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptySet())

    var picked by mutableStateOf(LetterSound.all.first())
        private set
    var check by mutableStateOf(LetterCheck(0))
        private set
    var wrong by mutableStateOf(emptySet<LetterSound>())
        private set
    var isFound by mutableStateOf(false)
        private set

    fun pick(letter: LetterSound) {
        picked = letter
        learning.heardLetter(letter.letter)
    }

    fun answer(letter: LetterSound) {
        if (isFound || letter in wrong) return
        if (letter == check.target) {
            isFound = true
            if (wrong.isEmpty()) learning.answered(check.skill, firstTry = true)
        } else {
            wrong = wrong + letter
            learning.answered(check.skill, firstTry = false)
        }
    }

    fun nextCheck() {
        check = LetterCheck(check.index + 1)
        wrong = emptySet()
        isFound = false
    }
}
