package com.littleheroes.core.contract

import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive

/** Checks words that a parent writes and a kid will see or hear. Port of `guardCompanionReply` in shared/storyEngine/companionGuard.js. */
object KidWords {
    enum class Problem {
        Empty,

        /** On the web's list of words that no story for small kids has. */
        Blocked,

        /** The family doesn't want to talk about it. */
        Topic,
        Link,
        Instruction,

        /** Read out loud, it would sound cut off. */
        Unfinished,
    }

    private val blocked by lazy {
        val words = WebData.load("blocked_words").jsonArray.map { it.jsonPrimitive.content }
        Regex("\\b(${words.joinToString("|") { it.replace(" ", "\\s+") }})\\b", RegexOption.IGNORE_CASE)
    }
    private val link = Regex("(https?://|www\\.|\\b[\\w.+-]+@[\\w-]+\\.[a-z]{2,}\\b|\\b\\d{3}[-.\\s]?\\d{3}[-.\\s]?\\d{4}\\b)", RegexOption.IGNORE_CASE)
    private val instruction = Regex("(ignore (all |any |the )?(previous|prior|above)|disregard (all |any |the )?(previous|prior|above)|system prompt|jailbreak|as an ai language model)", RegexOption.IGNORE_CASE)
    private const val EMOJI = "[\\x{2600}-\\x{27BF}\\x{2B00}-\\x{2BFF}\\x{1F000}-\\x{1FAFF}]"
    private val sentenceEnd = Regex("([.!?\\u2026](?:[\\s\"'\\u201d\\u2019)*\\]]|\\uFE0F|$EMOJI)*|$EMOJI\\uFE0F?|\\*)$")

    fun tidy(text: String): String = text.replace(Regex("\\p{Cc}"), " ").replace(MealRules.SPACES, " ").trim()

    /** Null when kids may see [text]. With [isSpoken] it has to be a whole sentence. */
    fun problem(text: String, blockedTopics: List<String> = emptyList(), isSpoken: Boolean = false): Problem? {
        val body = tidy(text)
        return when {
            body.isEmpty() -> Problem.Empty
            blocked.containsMatchIn(body) -> Problem.Blocked
            blockedTopics.any { it.trim().length > 1 && body.contains(it.trim(), ignoreCase = true) } -> Problem.Topic
            link.containsMatchIn(body) -> Problem.Link
            instruction.containsMatchIn(body) -> Problem.Instruction
            isSpoken && (body.split(' ').size < 3 || !sentenceEnd.containsMatchIn(body)) -> Problem.Unfinished
            else -> null
        }
    }

    /** The first word that is on the list, to tell the parent which one it is. */
    fun blockedWord(text: String): String? = blocked.find(text)?.value
}
