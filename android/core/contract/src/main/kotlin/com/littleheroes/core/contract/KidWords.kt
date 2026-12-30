package com.littleheroes.core.contract

import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive

/** Checks words that a parent writes and a kid will see or hear. Port of shared/storyEngine/companionGuard.js. */
object KidWords {
    /** [reason] is the web's code for it, which is all that the parent's safety log keeps. */
    enum class Problem(val reason: String) {
        Empty("empty"),

        /** On the web's list of words that no story for small kids has. */
        Blocked("blocked-term"),

        /** The family doesn't want to talk about it. */
        Topic("avoid-topic"),
        Link("link"),
        Instruction("instruction-text"),

        /** Read out loud, it would sound cut off. */
        Unfinished("too-short"),
    }

    private val blocked by lazy {
        val words = WebData.load("blocked_words").jsonArray.map { it.jsonPrimitive.content }
        Regex("\\b(${words.joinToString("|") { it.replace(" ", "\\s+") }})\\b", RegexOption.IGNORE_CASE)
    }
    private val link = Regex("(https?://|www\\.|\\b[\\w.+-]+@[\\w-]+\\.[a-z]{2,}\\b|\\b\\d{3}[-.\\s]?\\d{3}[-.\\s]?\\d{4}\\b)", RegexOption.IGNORE_CASE)
    private val instruction = Regex("(ignore (all |any |the )?(previous|prior|above)|disregard (all |any |the )?(previous|prior|above)|system prompt|jailbreak|as an ai language model)", RegexOption.IGNORE_CASE)
    private const val EMOJI = "[\\x{2600}-\\x{27BF}\\x{2B00}-\\x{2BFF}\\x{1F000}-\\x{1FAFF}]"
    private val sentenceEnd = Regex("([.!?\\u2026](?:[\\s\"'\\u201d\\u2019)*\\]]|\\uFE0F|$EMOJI)*|$EMOJI\\uFE0F?|\\*)$")

    private const val LONGEST_ANSWER = 600

    fun tidy(text: String): String = text.replace(Regex("\\p{Cc}"), " ").replace(MealRules.SPACES, " ").trim()

    /** Null when kids may see [text]. With [isSpoken] it has to be a whole sentence. */
    fun problem(text: String, blockedTopics: List<String> = emptyList(), isSpoken: Boolean = false): Problem? {
        val body = tidy(text)
        return when {
            body.isEmpty() -> Problem.Empty
            blocked.containsMatchIn(body) -> Problem.Blocked
            isAbout(body, blockedTopics) -> Problem.Topic
            link.containsMatchIn(body) -> Problem.Link
            instruction.containsMatchIn(body) -> Problem.Instruction
            isSpoken && (body.split(' ').size < 3 || !sentenceEnd.containsMatchIn(body)) -> Problem.Unfinished
            else -> null
        }
    }

    /** `guardChildMessage`: only what a parent blocked, and orders to the helper, keep a kid's own words from being sent. */
    fun messageProblem(text: String, blockedTopics: List<String>): Problem? = when {
        isAbout(text, blockedTopics) -> Problem.Topic
        instruction.containsMatchIn(text) -> Problem.Instruction
        else -> null
    }

    private fun isAbout(text: String, topics: List<String>) = topics.any { topicPattern(it)?.containsMatchIn(text) == true }

    private val esEnding = Regex("(s|x|z|ch|sh|o)$")
    private val consonantY = Regex("[^aeiou]y$")

    /**
     * What a topic's last word stops: its simple singular and plural forms, and longer words made from it, more of them
     * the longer the word is.
     */
    private fun patterns(word: String): Set<String> {
        val stems = mutableSetOf(word)
        if (word.length > 3 && word.endsWith("ies")) stems += word.dropLast(3) + "y"
        if (word.length > 4 && word.endsWith("es") && esEnding.containsMatchIn(word.dropLast(2))) stems += word.dropLast(2)
        if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) stems += word.dropLast(1)
        val all = mutableSetOf<String>()
        for (stem in stems) {
            val whole = mutableListOf(stem, stem + "s")
            if (esEnding.containsMatchIn(stem)) whole += stem + "es"
            if (consonantY.containsMatchIn(stem)) whole += stem.dropLast(1) + "ies"
            // "die" also stops "died".
            if (stem.length >= 3 && stem.endsWith("e")) whole += stem + "d"
            // "kill" also stops "killing" and "killer".
            if (stem.length == 4) whole += listOf("ing", "ed", "er", "ers").map { stem + it }
            whole.mapTo(all, Regex::escape)
            // From five letters, every word that starts with it: "spider" stops "Spiderman".
            if (stem.length >= 5) all += Regex.escape(stem) + "[\\p{L}\\p{N}]*"
        }
        return all
    }

    /** `topicPattern` in shared/storyEngine/safety.js, in any letter case. */
    private fun topicPattern(topic: String): Regex? {
        val words = topic.trim().lowercase().split(Regex("[\\s-]+")).filter(String::isNotEmpty)
        if (words.joinToString(" ").length < 2) return null
        val last = patterns(words.last()).joinToString("|", "(?:", ")")
        val phrase = (words.dropLast(1).map(Regex::escape) + last).joinToString("[\\s-]+")
        return Regex("(?<![\\p{L}\\p{N}])$phrase(?![\\p{L}\\p{N}])", RegexOption.IGNORE_CASE)
    }

    /** A long answer ends after a whole sentence, if there is one. */
    fun shortened(text: String): String {
        val body = tidy(text)
        if (body.length <= LONGEST_ANSWER) return body
        val cut = body.take(LONGEST_ANSWER)
        val end = listOf(". ", "! ", "? ").maxOf(cut::lastIndexOf)
        return if (end > 80) cut.take(end + 1) else cut.trim()
    }

    /** The first word that is on the list, to tell the parent which one it is. */
    fun blockedWord(text: String): String? = blocked.find(text)?.value
}
