package com.littleheroes.feature.learning.spelling

import com.littleheroes.core.contract.SpellingGame
import com.littleheroes.core.contract.SpellingRules
import com.littleheroes.core.data.SpellingWord
import kotlin.random.Random

/** Finds the real words among some spellings, see EnglishWords. */
internal typealias RealWords = suspend (Set<String>) -> Set<String>

/** One letter of a word is gone. [at] counts the word's letters. */
internal data class MissingLetter(val at: Int, val wrong: List<String>)

/**
 * The wrong answers for the words a parent typed. None of them is a real word, or one of the kid's other words.
 * A word without enough of them is left out of that game.
 */
internal class Puzzles private constructor(private val missing: Map<String, List<MissingLetter>>, private val wrong: Map<String, List<String>>) {
    fun canPlay(game: SpellingGame, word: SpellingWord): Boolean = when (game) {
        SpellingGame.Missing -> word.id in missing
        SpellingGame.Pick -> word.id in wrong
        SpellingGame.Mix -> lettersOf(word.text).distinctBy { it.key }.size > 1
        SpellingGame.Hear, SpellingGame.Cover, SpellingGame.Test -> true
    }

    /** The trickiest places come first, but not always the same one. */
    fun missing(word: SpellingWord, random: Random): MissingLetter {
        val places = missing.getValue(word.id)
        val place = places.take(TRICKIEST).random(random)
        return place.copy(wrong = place.wrong.take(4).shuffled(random).take(2))
    }

    fun wrong(word: SpellingWord, random: Random): List<String> = wrong.getValue(word.id).take(4).shuffled(random).take(2)

    companion object {
        private const val TRICKIEST = 3

        suspend fun of(words: List<SpellingWord>, realWords: RealWords): Puzzles {
            val letters = words.associate { it.id to missingLetters(it.text) }
            val spellings = words.associate { it.id to wrongSpellings(it.text) }
            val tried = words.flatMap { word ->
                spellings.getValue(word.id) + letters.getValue(word.id).flatMap { gone -> gone.wrong.map { with(word.text, gone.at, it) } }
            }
            val taken = realWords(tried.mapTo(mutableSetOf(), ::plain)) + words.map { plain(it.text) }
            fun isFree(spelling: String) = plain(spelling) !in taken
            return Puzzles(
                missing = words.mapNotNull { word ->
                    val places = letters.getValue(word.id)
                        .map { gone -> gone.copy(wrong = gone.wrong.filter { isFree(with(word.text, gone.at, it)) }) }.filter { it.wrong.size >= 2 }
                    if (places.isEmpty()) null else word.id to places
                }.toMap(),
                wrong = spellings.mapValues { (_, all) -> all.filter(::isFree) }.filterValues { it.size >= 2 },
            )
        }
    }
}

/** As the list of real words has them: small letters from a to z. "we're" counts as "were" then, which is safe. */
private fun plain(spelling: String) = lettersOf(spelling).joinToString("") { it.key }

/** The word with another letter in one place. */
private fun with(word: String, at: Int, letter: String): String =
    lettersOf(word).withIndex().joinToString("") { (i, own) -> own.markBefore + if (i == at) letter else own.text }

private const val VOWELS = "aeiou"

/** Letters that sound or look alike, the most alike first. */
private val alike = mapOf(
    "a" to "eoui", "b" to "dpv", "c" to "ksg", "d" to "tbg", "e" to "iauo", "f" to "vphs", "g" to "jckd", "h" to "wnk", "i" to "eyau", "j" to "gyh",
    "k" to "cgx", "l" to "rtw", "m" to "nwb", "n" to "mrh", "o" to "uaei", "p" to "bdt", "q" to "kgc", "r" to "lnw", "s" to "czx", "t" to "dpk",
    "u" to "oaie", "v" to "fbw", "w" to "vmr", "x" to "szk", "y" to "ieg", "z" to "sxc",
)

/** Every place a letter can be missing from, the trickiest first: double letters, vowels, the rest, and the first letter last. */
internal fun missingLetters(word: String): List<MissingLetter> {
    val letters = lettersOf(word)
    if (letters.size < 2) return emptyList()
    val keys = letters.map { it.key }
    return letters.indices.mapNotNull { at ->
        val near = alike[keys[at]]?.map { it.toString() } ?: return@mapNotNull null
        val more = if (keys[at] in VOWELS) emptyList() else listOf("t", "n", "s", "r", "l", "d", "m", "p") - near.toSet() - keys[at]
        val wrong = near + more
        MissingLetter(at, if (letters[at].text == keys[at]) wrong else wrong.map(String::uppercase).filter { it != letters[at].text })
    }.sortedBy { (at) ->
        when {
            at == 0 -> 3
            keys[at] == keys[at - 1] || keys[at] == keys.getOrNull(at + 1) -> 0
            keys[at] in VOWELS -> 1
            else -> 2
        }
    }
}

/** Parts that sound the same, or nearly. Kids mix these up. */
private val soundAlikes = listOf(
    "tion" to "shun", "ough" to "uff", "augh" to "auf", "igh" to "ie", "eigh" to "ay", "ph" to "f", "wh" to "w", "kn" to "n", "wr" to "r", "ck" to "k",
    "ie" to "ei", "ei" to "ie", "ea" to "ee", "ee" to "ea", "ai" to "ay", "ay" to "ai", "ey" to "ay", "oa" to "ow", "ow" to "ou", "ou" to "ow", "oo" to "ou",
    "au" to "aw", "aw" to "au", "er" to "ur", "ir" to "er", "ur" to "er", "or" to "er", "ar" to "er", "le" to "el", "qu" to "kw", "ch" to "sh", "th" to "f",
    "dge" to "ge", "ce" to "se", "se" to "ce", "ge" to "je", "c" to "k", "k" to "c", "y" to "ie", "z" to "s", "x" to "ks", "u" to "oo", "i" to "e", "e" to "i", "a" to "e", "o" to "u",
)

/** Spellings a kid could write for [word], the most likely first. The first letter stays, so that the word is still easy to see. */
internal fun wrongSpellings(word: String): List<String> {
    val letters = lettersOf(word)
    val low = word.lowercase()
    if (letters.size < 2 || low.length != word.length || letters.any { it.text.length != 1 }) return emptyList()
    val alike = soundAlikes.flatMap { (from, to) ->
        Regex(from).findAll(low).map { it.range }.filter { it.first > 0 || from.length > 1 }.map { word.replaceRange(it, to.fixCase(word, it.first)) }
    }
    val inside = 1..word.lastIndex
    fun isLetter(at: Int) = word[at].isLetter()
    val single = inside.filter { low[it] == low[it - 1] }.map { word.removeRange(it, it + 1) }
    val silentE = listOfNotNull(word.dropLast(1).takeIf { low.length > 3 && low.endsWith("e") })
    val swapped = inside.filter { it > 1 && isLetter(it) && isLetter(it - 1) && low[it] != low[it - 1] }
        .map { word.replaceRange(it - 1, it + 1, "${word[it]}${word[it - 1]}") }
    val noVowel = inside.filter { low.length > 3 && low[it] in VOWELS }.map { word.removeRange(it, it + 1) }
    val double = inside.filter { isLetter(it) && low[it] !in "aeiouhjkqvwxy" && low[it] != low[it - 1] && low[it] != low.getOrNull(it + 1) }
        .map { word.replaceRange(it, it + 1, "${word[it]}${word[it]}") }
    // One of each kind in turn, so that the two that are shown differ.
    val kinds = listOf(swapped, single + silentE + noVowel, alike, double)
    return (0 until kinds.maxOf { it.size }).flatMap { i -> kinds.mapNotNull { it.getOrNull(i) } }
        .filter { SpellingRules.key(it) != low && SpellingRules.cleanWord(it) == it }.distinctBy(SpellingRules::key)
}

private fun String.fixCase(word: String, at: Int) = if (word[at].isUpperCase()) replaceFirstChar { it.uppercase() } else this
