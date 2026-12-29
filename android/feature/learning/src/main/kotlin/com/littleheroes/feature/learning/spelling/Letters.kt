package com.littleheroes.feature.learning.spelling

import java.text.Normalizer

/** A word's letters, each with the apostrophe or hyphen that stands right before it. Kids never type those. */
internal class Letter(val text: String, val markBefore: String) {
    /** Without accent and in lower case, as the keys have it. */
    val key: String = keyOf(text)
}

private val ACCENTS = Regex("\\p{M}+")

internal fun keyOf(letter: String): String = Normalizer.normalize(letter, Normalizer.Form.NFD).replace(ACCENTS, "").lowercase()

internal fun lettersOf(word: String): List<Letter> {
    val letters = mutableListOf<Letter>()
    var mark = ""
    for (point in word.codePoints().toArray()) {
        val text = String(Character.toChars(point))
        if (text == "'" || text == "-") {
            mark = text
        } else {
            letters += Letter(text, mark)
            mark = ""
        }
    }
    return letters
}

/** What the kid typed, with the word's own marks in their places. When it is right, it is the word itself. */
internal fun written(word: String, typed: List<String>): String {
    val letters = lettersOf(word)
    if (typed == letters.map { it.key }) return word
    return typed.withIndex().joinToString("") { (at, letter) -> letters.getOrNull(at)?.markBefore.orEmpty() + letter }
}

/** How many letters are right from the start. */
internal fun rightFromStart(word: String, typed: List<String>): Int =
    lettersOf(word).zip(typed).takeWhile { (letter, key) -> letter.key == key }.size

/** Keys for letters that aren't a to z, such as an ø. An é is an e. */
internal fun extraKeys(words: List<String>): List<String> =
    words.flatMap(::lettersOf).map { it.key }.distinct().filterNot { it.length == 1 && it[0] in 'a'..'z' }.sorted()
