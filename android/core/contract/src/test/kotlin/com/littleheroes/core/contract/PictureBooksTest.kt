package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PictureBooksTest {
    private fun JsonElement?.text() = (this as? JsonPrimitive)?.takeIf { it.isString }?.content
    private fun JsonElement?.texts() = (this as? JsonArray).orEmpty().mapNotNull { it.text() }
    private fun texts(values: List<String>) = JsonArray(values.map(::JsonPrimitive))

    private fun JsonObject.book() = PictureBook(
        this["slug"].text().orEmpty(), this["title"].text().orEmpty(), this["level"]?.jsonPrimitive?.content?.toIntOrNull(),
        this["description"].text().orEmpty(), this["authors"].texts(), this["illustrators"].texts(), this["publisher"].text().orEmpty(),
        this["cover"].text(), this["hasAudio"]?.jsonPrimitive?.booleanOrNull == true,
    )

    @Test
    fun booksAreReadLikeTheWeb() = assertMatchesWeb("books") { fn, args ->
        when (fn) {
            "storyWeaverBookUrl" -> JsonPrimitive(PictureBooks.address(args[0].jsonPrimitive.content))
            else -> PictureBooks.tidy(args[0].jsonObject.book())?.let {
                JsonObject(
                    mapOf(
                        "id" to JsonPrimitive(it.slug.substringBefore('-').toInt()), "slug" to JsonPrimitive(it.slug), "title" to JsonPrimitive(it.title),
                        "level" to (it.level?.let(::JsonPrimitive) ?: JsonNull), "language" to JsonPrimitive("English"),
                        "description" to JsonPrimitive(it.description), "authors" to texts(it.authors), "illustrators" to texts(it.illustrators),
                        "publisher" to JsonPrimitive(it.publisher), "cover" to JsonPrimitive(it.coverUrl.orEmpty()), "hasAudio" to JsonPrimitive(it.readsAlong),
                    ),
                )
            } ?: JsonNull
        }
    }

    @Test
    fun blockedTopicsHideTheSameBooks() = assertMatchesWeb("book_safety") { _, args ->
        JsonPrimitive(PictureBooks.isAllowed(args[0].jsonObject.book(), args[1].jsonObject["avoidTopics"].texts()))
    }

    @Test
    fun aShelfIsReadLikeTheWeb() = assertMatchesWeb("book_shelf") { _, args ->
        val saved = args[0] as? JsonObject
        val shelf = BookShelf.tidy(
            BookShelf(
                saved?.get("savedSlugs").texts(),
                (saved?.get("recentlyOpened") as? JsonArray).orEmpty().map { it.jsonObject }.map { OpenedBook(it.book(), it["openedAt"]?.jsonPrimitive?.longOrNull ?: 0) },
                (saved?.get("preferredLevel") as? JsonPrimitive)?.contentOrNull,
                (saved?.get("readAlongOnly") as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull,
            ),
        )
        JsonObject(
            buildMap {
                put("savedSlugs", texts(shelf.saved))
                put(
                    "recentlyOpened",
                    JsonArray(
                        shelf.recent.map { (book, at) ->
                            JsonObject(
                                mapOf(
                                    "slug" to JsonPrimitive(book.slug), "title" to JsonPrimitive(book.title), "level" to (book.level?.let(::JsonPrimitive) ?: JsonNull),
                                    "cover" to JsonPrimitive(book.coverUrl.orEmpty()), "hasAudio" to JsonPrimitive(book.readsAlong), "openedAt" to JsonPrimitive(at),
                                ),
                            )
                        },
                    ),
                )
                shelf.chosenLevel?.let { put("preferredLevel", JsonPrimitive(it)) }
                shelf.chosenReadsAlong?.let { put("readAlongOnly", JsonPrimitive(it)) }
            },
        )
    }

    @Test
    fun aKidGetsTheWebsBookLevel() = assertMatchesWeb("book_levels") { _, args ->
        val hero = args[0].jsonObject
        JsonPrimitive(
            PictureBooks.levelFor(
                hero["gameDifficulty"].text(), hero["readingLevel"].text(), hero["storyProfile"]?.jsonObject?.get("ageBand").text(),
            ),
        )
    }

    @Test
    fun gettingBetterOnlyEverRaisesTheLevel() {
        assertEquals(3, PictureBooks.levelFor("easy", "early", null, reached = "hard"))
        assertEquals(2, PictureBooks.levelFor("easy", "early", null, reached = "easy"))
    }

    @Test
    fun interestsAreCleanedLikeTheWeb() = assertMatchesWeb("interests") { _, args -> texts(PictureBooks.interests(args[0].texts())) }

    @Test
    fun theStartersComeFromTheWeb() {
        assertEquals(19, PictureBooks.starters.size)
        assertTrue(PictureBooks.starters.all { it.coverUrl != null && it.authors.isNotEmpty() })
        val moon = PictureBooks.starters.first { it.title == "The Night the Moon Went Missing" }
        assertTrue(PictureBooks.isAbout(moon, listOf("Space")))
        assertFalse(PictureBooks.isAbout(moon, listOf("trains")))
    }

    @Test
    fun aBookWithoutDetailsStillHasAName() = assertEquals("The Big Storm", PictureBooks.titleFrom("9-the-big-storm"))
}
