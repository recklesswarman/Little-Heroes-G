package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.util.Locale

/** A free picture book on StoryWeaver. Its license asks us to show who made it. */
data class PictureBook(
    /** Its ID and its place on the website. */
    val slug: String,
    val title: String,
    /** 1 to 4, from first words to reading alone. */
    val level: Int? = null,
    val description: String = "",
    val authors: List<String> = emptyList(),
    val illustrators: List<String> = emptyList(),
    val publisher: String = "",
    val coverUrl: String? = null,
    val readsAlong: Boolean = false,
)

/** The picture book rules of shared/storyweaver and shared/heroPersonalization.js. The tests compare both. */
object PictureBooks {
    const val ORIGIN = "https://storyweaver.org.in"
    const val MAX_SAVED = 30
    const val MAX_RECENT = 20

    private val slugShape = Regex("^[0-9]+-[a-z0-9-]+$", RegexOption.IGNORE_CASE)
    private val coverShape = Regex(
        "^https://(?:storage\\.googleapis\\.com/static\\.storyweaver\\.org\\.in|static\\.storyweaver\\.org\\.in)/", RegexOption.IGNORE_CASE,
    )
    private val spaces = Regex("\\s+")

    fun isSlug(text: String) = slugShape.matches(text)

    fun coverOrNull(url: String?) = url?.takeIf(coverShape::containsMatchIn)

    private fun tidy(text: String?, max: Int) = text.orEmpty().replace(spaces, " ").trim().take(max)

    /** Null when it can't be opened or has no name. */
    fun tidy(raw: PictureBook): PictureBook? {
        val slug = tidy(raw.slug, 160)
        val title = tidy(raw.title, 160)
        if (!isSlug(slug) || title.isEmpty()) return null
        fun people(names: List<String>) = names.map { tidy(it, 80) }.filter { it.isNotEmpty() }.take(6)
        return raw.copy(
            slug = slug, title = title, description = tidy(raw.description, 400), publisher = tidy(raw.publisher, 120),
            authors = people(raw.authors), illustrators = people(raw.illustrators), coverUrl = coverOrNull(raw.coverUrl),
        )
    }

    fun address(slug: String): String = if (isSlug(slug)) "$ORIGIN/en/stories/$slug" else ORIGIN

    /** The shelf that is always there, also without a connection. */
    val starters: List<PictureBook> by lazy {
        WebData.load("picture_books").jsonArray.map { it.jsonObject }.mapNotNull { book ->
            fun names(key: String) = (book[key] as? JsonArray).orEmpty().map { it.jsonPrimitive.content }
            tidy(
                PictureBook(
                    slug = book.getValue("slug").jsonPrimitive.content,
                    title = book.getValue("title").jsonPrimitive.content,
                    level = book.getValue("level").jsonPrimitive.int,
                    description = book.getValue("description").jsonPrimitive.content,
                    authors = names("authors"),
                    illustrators = names("illustrators"),
                    publisher = book.getValue("publisher").jsonPrimitive.content,
                    coverUrl = book.getValue("cover").jsonPrimitive.content,
                    readsAlong = book.getValue("hasAudio").jsonPrimitive.boolean,
                ),
            )
        }
    }

    private fun slugWords(slug: String) = slug.replace(Regex("^\\d+-"), "").replace('-', ' ').replace(spaces, " ").trim()

    /** False when the parent blocked something this book is about. */
    fun isAllowed(book: PictureBook, blockedTopics: List<String>): Boolean {
        val words = listOf(book.title.trim(), book.description.trim(), slugWords(book.slug)).filter { it.isNotEmpty() }
            .joinToString(" ").lowercase(Locale.ROOT)
        return blockedTopics.mapNotNull(StoryRules::cleanTopic).none { it in words }
    }

    /** A name for a saved book that this tablet knows nothing else about. */
    fun titleFrom(slug: String): String =
        slugWords(slug).split(' ').joinToString(" ") { word -> word.replaceFirstChar { it.uppercase(Locale.ROOT) } }

    private const val MAX_INTERESTS = 8

    /** What a kid likes, as their parent wrote it down. */
    fun interests(saved: List<String>): List<String> = saved
        .map { it.replace(Regex("[\\x00-\\x1f\\x7f]"), " ").replace(Regex("[^A-Za-z0-9 &'-]"), "").replace(spaces, " ").trim().take(24).trim() }
        .filter { it.isNotEmpty() }.distinctBy { it.lowercase(Locale.ROOT) }.take(MAX_INTERESTS)

    /** From src/views/StoryLibraryView.js. They only decide which books come first. */
    private val relatedWords = mapOf(
        "dinosaur" to listOf("dinosaur", "dino", "rex"),
        "space" to listOf("space", "star", "planet", "moon", "rocket", "astronaut"),
        "ocean" to listOf("ocean", "sea", "fish", "whale", "water", "river"),
        "train" to listOf("train", "rail", "engine"),
        "robot" to listOf("robot", "machine", "invent"),
        "animal" to listOf("animal", "bird", "dog", "cat", "butterfly", "lion", "tiger", "elephant", "bear"),
        "soccer" to listOf("soccer", "football", "ball", "goal"),
        "art" to listOf("art", "paint", "draw", "color", "colour"),
    )

    fun isAbout(book: PictureBook, interests: List<String>): Boolean {
        val words = "${book.title} ${book.description} ${book.slug}".lowercase(Locale.ROOT)
        return interests.any { raw ->
            val term = raw.trim().lowercase(Locale.ROOT)
            val stem = if (term.length > 3) term.removeSuffix("s") else term
            (relatedWords[term] ?: relatedWords[stem] ?: listOf(term, stem)).any { it.length >= 2 && it in words }
        }
    }

    /** The books for a kid's reading: 1, 2 or 3. [reached] is the reading game level they worked up to, if any. */
    fun levelFor(gameDifficulty: String?, readingLevel: String?, storyAgeBand: String?, reached: String? = null): Int {
        val reading = readingLevel?.trim()?.lowercase(Locale.ROOT)
        val age = storyAgeBand?.trim()
        val game = gameDifficulty?.trim()?.lowercase(Locale.ROOT)
        val usual = byReading[reading] ?: byAge[age]?.takeIf { it != 2 } ?: byGame[game] ?: byAge[age] ?: 2
        return maxOf(usual, byGame[reached] ?: usual)
    }

    private val byReading = mapOf("pre_reader" to 1, "early" to 2, "independent" to 3)
    private val byAge = mapOf("3-4" to 1, "5-6" to 2, "7-8" to 3)
    private val byGame = mapOf("easy" to 1, "medium" to 2, "hard" to 3)
}

/** What a kid did with picture books. [level] is null for all levels. */
data class BookShelf(
    val saved: List<String> = emptyList(),
    val recent: List<OpenedBook> = emptyList(),
    /** What the kid chose by hand: "all", "1", "2" or "3". Null until then. */
    val chosenLevel: String? = null,
    val chosenReadsAlong: Boolean? = null,
) {
    companion object {
        private val levels = setOf("all", "1", "2", "3")

        fun tidy(raw: BookShelf) = BookShelf(
            saved = raw.saved.map { it.trim() }.filter(PictureBooks::isSlug).distinct().take(PictureBooks.MAX_SAVED),
            recent = raw.recent.mapNotNull { opened ->
                val book = PictureBooks.tidy(opened.book) ?: return@mapNotNull null
                opened.copy(book = book.copy(level = book.level?.takeIf { it in 1..4 }))
            }.distinctBy { it.book.slug }.take(PictureBooks.MAX_RECENT),
            chosenLevel = raw.chosenLevel?.takeIf { it in levels },
            chosenReadsAlong = raw.chosenReadsAlong,
        )
    }
}

/** [at] is in milliseconds. */
data class OpenedBook(val book: PictureBook, val at: Long)
