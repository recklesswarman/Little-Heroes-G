package com.littleheroes.core.contract

import java.util.Locale

/** The story settings rules of shared/storyEngine/controls.js and memory.js. The tests compare both. */
object StoryRules {
    const val MAX_TOPICS = 20
    const val MAX_TOPIC_LENGTH = 30
    const val MAX_IDEAS = 10
    const val MAX_IDEA_LENGTH = 120
    const val MAX_LOG = 30
    private const val MAX_FRIENDS = 12

    private val spaces = Regex("\\s+")

    internal fun String.squash(max: Int) = replace(spaces, " ").trim().take(max).trim()

    /** A topic as it is saved and compared, or null when it is too short to mean anything. */
    fun cleanTopic(raw: String): String? =
        raw.replace(Regex("[^\\p{L}\\p{N} '’-]"), " ").replace(spaces, " ").trim().lowercase(Locale.ROOT)
            .take(MAX_TOPIC_LENGTH).trim().takeIf { it.length >= 2 }

    /**
     * An idea tidied into one sentence, or null when it doesn't have the shape of one. The server
     * also checks it for scary words.
     */
    fun tidyIdea(raw: String): String? {
        val base = raw.squash(200).replace(Regex("[.!?\\s]+$"), "")
        if (base.isEmpty()) return null
        val text = base.take(1).uppercase(Locale.ROOT) + base.drop(1).lowercase(Locale.ROOT) + "."
        if (text.length > MAX_IDEA_LENGTH || notInIdeas.containsMatchIn(text)) return null
        return text.takeIf { it.count { mark -> mark in ".!?" } == 1 }
    }

    private val notInIdeas = Regex("https?:|www\\.|@|[\"“”{}`]|[0-9]", RegexOption.IGNORE_CASE)

    data class Friend(val name: String, val role: String, val trait: String, val count: Int, val lastSeen: Long)

    /** The friends a kid still has: without repeats and removed ones, the most familiar first. */
    fun friends(saved: List<Friend>, removedAt: Map<String, Long>, clearedAt: Long): List<Friend> =
        saved.map { it.copy(name = it.name.squash(24), role = it.role.squash(24), trait = it.trait.squash(24), count = it.count.coerceAtLeast(1)) }
            .filter { friend ->
                val removed = maxOf(clearedAt, removedAt.entries.find { it.key.squash(24).lowercase(Locale.ROOT) == friend.name.lowercase(Locale.ROOT) }?.value ?: 0)
                friend.name.isNotEmpty() && (removed == 0L || friend.lastSeen > removed)
            }
            .groupBy { it.name.lowercase(Locale.ROOT) }.values
            .map { same ->
                same.reduce { have, next ->
                    (if (next.lastSeen >= have.lastSeen) next else have)
                        .copy(count = maxOf(have.count, next.count), lastSeen = maxOf(have.lastSeen, next.lastSeen))
                }
            }
            .sortedWith(compareByDescending<Friend> { it.count }.thenByDescending { it.lastSeen })
            .take(MAX_FRIENDS)

    /** A reason from the safety log without anything after it. It never holds the words themselves. */
    fun cleanReason(raw: String): String =
        raw.substringBefore(':').lowercase(Locale.ROOT).replace(Regex("[^a-z-]"), "").take(40).ifEmpty { "unspecified" }
}

/** How stories are written for a kid. [key] is the web's value. */
enum class StoryAge(val key: String) { Threes("3-4"), Fives("5-6"), Sevens("7-8") }

enum class StoryMood(val key: String) { Calm("calm"), Cozy("cozy"), Silly("silly"), Adventure("adventurous") }

/** [It] is only for pets. */
enum class Pronouns(val key: String) { They("they"), It("it"), She("she"), He("he") }

/** What a safety filter did. [key] is the web's value. */
enum class SafetyKind(val key: String) {
    WishBlocked("wish-blocked"),
    ChapterFallback("chapter-fallback"),
    PlanFallback("plan-fallback"),
    ReplyBlocked("chat-reply-blocked"),
    MessageBlocked("chat-message-blocked"),
    BooksHidden("library-book-filtered"),
}

data class StoryProfile(
    val age: StoryAge = StoryAge.Fives,
    val mood: StoryMood = StoryMood.Calm,
    val kid: Pronouns = Pronouns.They,
    val pet: Pronouns = Pronouns.They,
) {
    companion object {
        /** Anything unknown counts as not chosen yet. */
        fun of(age: String?, mood: String?, kid: String?, pet: String?): StoryProfile {
            val usual = StoryProfile()
            return StoryProfile(
                age = StoryAge.entries.find { it.key == age } ?: usual.age,
                mood = StoryMood.entries.find { it.key == mood } ?: usual.mood,
                kid = Pronouns.entries.find { it.key == kid && it != Pronouns.It } ?: usual.kid,
                pet = Pronouns.entries.find { it.key == pet } ?: usual.pet,
            )
        }
    }
}

/** [at] is in milliseconds, 0 when unknown. */
data class SafetyEvent(val at: Long, val kind: SafetyKind, val heroId: String, val reason: String) {
    data class Saved(val at: Long, val kind: String?, val heroId: String?, val reason: String?)

    companion object {
        /** Newest first, without kinds this version doesn't know. */
        fun log(saved: List<Saved>): List<SafetyEvent> = saved.mapNotNull { event ->
            val kind = SafetyKind.entries.find { it.key == event.kind } ?: return@mapNotNull null
            SafetyEvent(event.at, kind, event.heroId.orEmpty().trim().take(60), StoryRules.cleanReason(event.reason.orEmpty()))
        }.sortedByDescending { it.at }.take(StoryRules.MAX_LOG)
    }
}
