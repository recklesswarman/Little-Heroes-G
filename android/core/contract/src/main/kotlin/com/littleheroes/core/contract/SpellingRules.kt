package com.littleheroes.core.contract

import java.text.Normalizer

/** The games with a kid's spelling words, in the order of the approved sketch. [key] is the name they are saved under. */
enum class SpellingGame(val key: String, val startsOn: Boolean = true) {
    Hear("hear"), Missing("missing"), Mix("mix"), Cover("cover"),

    /** Shows wrong spellings, so a parent switches it on. */
    Pick("pick", startsOn = false),
    Test("test"),
}

/** The rules of shared/spelling.js, so that a parent sees what will be saved. The server checks everything again. */
object SpellingRules {
    const val MAX_WORD_LENGTH = 24
    const val MAX_HINT_LENGTH = 80
    const val MAX_WEEK_WORDS = 20
    const val MAX_PAST_WEEKS = 40
    const val MAX_TESTS = 20
    const val USUAL_ROUND_WORDS = 5
    val roundWords = 3..10

    /** The words in what a parent typed or pasted, once each, and the pieces that can't be used. */
    data class Found(val words: List<String>, val refused: List<String>)

    private val between = Regex("[\\n\\r,;\\t]+")
    private val bullet = Regex("^(?:[0-9]{1,3}[.)]|[-*\\u2022])\\s*")
    private val wordEnd = Regex("[.!?]+$")
    private val word = Regex("[\\p{L}\\p{M}]+(?:['-][\\p{L}\\p{M}]+)*")
    private val gaps = Regex("[\\p{Cc}\\p{Cf}\\p{Z}\\s]+")

    /** One word as it is saved, or null when it can't be a spelling word. */
    fun cleanWord(raw: String): String? {
        if (raw.length > 200) return null
        val text = normal(raw).replace(Regex("[\\u2018\\u2019\\u02bc]"), "'").replace(Regex("[\\u2010\\u2011]"), "-").trim()
        return text.takeIf { word.matches(it) && letters(it) <= MAX_WORD_LENGTH }
    }

    /** A hint as plain text, "" for none, or null when it can't be one. */
    fun cleanHint(raw: String): String? {
        if (raw.length > 1000) return null
        val hint = normal(raw).replace(gaps, " ").trim()
        return hint.takeIf { letters(it) <= MAX_HINT_LENGTH && '<' !in it && '>' !in it }
    }

    /** Words that differ only in upper and lower case are the same word. */
    fun key(word: String): String = normal(word).lowercase()

    /** What a kid wrote in a test counts whatever apostrophe or capital they used. */
    fun isRight(wrote: String, word: String): Boolean = cleanWord(wrote)?.let(::key) == key(word)

    fun find(text: String): Found {
        val words = linkedMapOf<String, String>()
        val refused = mutableListOf<String>()
        for (raw in pieces(text)) {
            val word = cleanWord(raw)
            if (word == null) refused += raw else words.putIfAbsent(key(word), word)
        }
        return Found(words.values.toList(), refused)
    }

    /** The same text without one of its words. */
    fun without(text: String, word: String): String = pieces(text).filter { cleanWord(it)?.let(::key) != key(word) }.joinToString(", ")

    /** "1. garden", "2) bridge" and "- planet" come from pasted lists. */
    private fun pieces(text: String): List<String> =
        text.split(between).map { it.trim().replace(bullet, "").replace(wordEnd, "").trim() }.filter { it.isNotEmpty() }

    private fun normal(text: String) = Normalizer.normalize(text, Normalizer.Form.NFC)
    private fun letters(text: String) = text.codePointCount(0, text.length)
}
