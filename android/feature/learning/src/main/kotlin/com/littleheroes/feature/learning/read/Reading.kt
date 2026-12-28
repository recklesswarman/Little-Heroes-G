package com.littleheroes.feature.learning.read

import java.util.Locale

/**
 * Compares what a kid read with the sentence, as in src/services/readAlongService.js. It is kind:
 * words that sound the same count, so do small slips on long words, and a longer sentence may miss
 * one or two.
 */
data class Reading(val heard: List<Boolean>, val heardAnything: Boolean) {
    val isGood get() = heard.isNotEmpty() && heard.count { !it } <= mayMiss(heard.size)

    companion object {
        /** One entry for each word of [sentence], split at the spaces. */
        fun of(sentence: String, spoken: String): Reading {
            val target = words(sentence)
            val said = words(spoken)
            // The longest run of matches in the sentence's own order, so a word said twice counts once.
            val best = Array(target.size + 1) { IntArray(said.size + 1) }
            for (i in 1..target.size) for (j in 1..said.size) {
                val with = if (matches(target[i - 1], said[j - 1])) best[i - 1][j - 1] + 1 else 0
                best[i][j] = maxOf(best[i - 1][j], best[i][j - 1], with)
            }
            val heard = MutableList(target.size) { false }
            var i = target.size
            var j = said.size
            while (i > 0 && j > 0) {
                when {
                    matches(target[i - 1], said[j - 1]) && best[i][j] == best[i - 1][j - 1] + 1 -> {
                        heard[i - 1] = true
                        i--
                        j--
                    }
                    best[i - 1][j] >= best[i][j - 1] -> i--
                    else -> j--
                }
            }
            return Reading(heard, said.isNotEmpty())
        }

        internal fun mayMiss(words: Int) = if (words <= 3) 0 else if (words <= 8) 1 else 2

        internal fun words(text: String): List<String> = text.lowercase(Locale.US).replace('’', '\'').replace('‘', '\'')
            .replace(Regex("[-_]"), " ").replace(Regex("[^a-z0-9' ]+"), " ").split(Regex("\\s+"))
            .map { it.trim('\'') }.filter { it.isNotEmpty() }
            .map { word -> word.toIntOrNull()?.let(numbers::getOrNull) ?: word }

        internal fun matches(target: String, said: String): Boolean = target == said ||
            sounds[target].let { it != null && it == sounds[said] } ||
            // On short words one letter is a real mistake: cat and cut, they and then.
            (target.length >= 5 && said.length >= 5 && isOneSlip(target, said))

        /** One letter more, less or other. */
        private fun isOneSlip(a: String, b: String): Boolean {
            if (kotlin.math.abs(a.length - b.length) > 1) return false
            val start = a.commonPrefixWith(b).length
            val end = a.drop(start).commonSuffixWith(b.drop(start)).length
            return maxOf(a.length, b.length) - start - end <= 1
        }

        private val numbers = listOf(
            "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen",
            "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty",
        )

        /** Words that sound the same. A kid can't choose the spelling the tablet picks. */
        private val sounds: Map<String, Int> = listOf(
            "to too two", "there their they're", "see sea", "no know", "one won", "for four fore", "be bee", "here hear", "sun son", "by buy bye",
            "our hour", "right write", "red read", "made maid", "road rode", "knight night", "new knew", "would wood", "plain plane", "sail sale", "tale tail",
        ).flatMapIndexed { i, group -> group.split(' ').map { it to i } }.toMap()
    }
}
