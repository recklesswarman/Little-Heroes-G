package com.littleheroes.feature.learning.quiz

import com.littleheroes.core.contract.WebData
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** A letter and its sound (shared/phonics.js). [say] is written for a reading voice, such as "mmm". */
data class LetterSound(val letter: String, val say: String, val word: String) {
    val pair get() = "$letter${letter.lowercase()}"

    companion object {
        val all: List<LetterSound> by lazy {
            WebData.load("letter_sounds").jsonArray.map { it.jsonObject }.map { card ->
                fun text(key: String) = card.getValue(key).jsonPrimitive.content
                LetterSound(text("letter"), text("say"), text("word"))
            }
        }
    }
}

/** The small check beside the letters, as in getSoundCheckPrompt of src/views/LetterSoundsView.js. */
class LetterCheck(val index: Int) {
    private val at = index.mod(LetterSound.all.size)
    val target = LetterSound.all[at]
    val answers: List<LetterSound> = listOf(LetterSound.all[(at + 7) % 26], LetterSound.all[(at + 15) % 26]).toMutableList().apply { add(index % 3, target) }

    /** Even ones train the sound, odd ones the letter's name. */
    val asksSound get() = index % 2 == 0
    val skill get() = if (asksSound) "RF.K.3.a" else "RF.K.1.d"
}
