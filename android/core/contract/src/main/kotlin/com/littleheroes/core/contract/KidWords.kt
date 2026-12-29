package com.littleheroes.core.contract

import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive

/** Checks words that a parent writes and a kid will see or hear. Port of `guardCompanionReply` in shared/storyEngine/companionGuard.js. */
object KidWords {
    const val CHAT_REPLY_MAX = 600
    const val CHAT_TOPICS_MAX = 20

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

    /** Parent topics to avoid: cleaned, deduped, bounded to [CHAT_TOPICS_MAX]. */
    fun cleanTopics(vararg lists: List<String>): List<String> {
        val out = mutableListOf<String>()
        for (list in lists) {
            for (raw in list) {
                val t = StoryRules.cleanTopic(raw)
                if (t != null && t !in out) out.add(t)
                if (out.size >= CHAT_TOPICS_MAX) return out
            }
        }
        return out
    }

    /**
     * A kid's message before it is sent: only the parent's avoided topics and instruction text stop it.
     * Port of `guardChildMessage`.
     */
    fun outgoingProblem(text: String, blockedTopics: List<String> = emptyList()): Problem? = when {
        blockedTopics.any { it.trim().length > 1 && text.contains(it.trim(), ignoreCase = true) } -> Problem.Topic
        instruction.containsMatchIn(text) -> Problem.Instruction
        else -> null
    }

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

    /**
     * Checks and tidies a companion reply before a child sees or hears it, cutting at a sentence if
     * longer than [maxLength]. Returns null when blocked. Port of `guardCompanionReply`.
     */
    fun reply(text: String, blockedTopics: List<String> = emptyList(), maxLength: Int = CHAT_REPLY_MAX): String? {
        if (problem(text, blockedTopics, isSpoken = true) != null) return null
        var body = tidy(text)
        if (maxLength > 0 && body.length > maxLength) {
            val cut = body.take(maxLength)
            val end = maxOf(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "))
            body = if (end > 80) cut.take(end + 1) else cut.trim()
        }
        return body
    }

    /** A kind fixed line in the pet's voice when a message or reply is blocked. Port of `safeCompanionLine`. */
    fun safeLine(petName: String = "Your pet", childName: String = "Little Hero", seed: Int = 0): String {
        val pet = petName.ifEmpty { "Your pet" }.take(40)
        val child = childName.ifEmpty { "Little Hero" }.take(30)
        val index = (kotlin.math.abs(seed.toLong()) % 4L).toInt()
        return when (index) {
            0 -> "*Wiggle ears!* $pet would love to talk about something cozy and fun, $child! Tell me about your day!"
            1 -> "*Happy hop!* Let's talk about something super fun instead, $child! What was the best part of your day?"
            2 -> "*Warm smile!* $pet is thinking about our next adventure, $child! Want to hear about it?"
            else -> "*Gentle cheer!* $child, you are doing great! Let's find something fun to do together!"
        }
    }

    /** The first word that is on the list, to tell the parent which one it is. */
    fun blockedWord(text: String): String? = blocked.find(text)?.value
}
