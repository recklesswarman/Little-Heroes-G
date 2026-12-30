package com.littleheroes.core.contract

/** Ordinary English words, only to keep a real word from being offered as a wrong answer. See licenses/scowl-words.txt. */
object EnglishWords {
    /** The ones of [spellings], in lower case, that are real words. Reads the whole list, so not on the main thread. */
    fun among(spellings: Set<String>): Set<String> {
        val stream = requireNotNull(EnglishWords::class.java.getResourceAsStream("/words/english.txt")) { "The list of words is missing" }
        return stream.bufferedReader().useLines { all -> all.filterTo(mutableSetOf()) { it in spellings } }
    }
}
