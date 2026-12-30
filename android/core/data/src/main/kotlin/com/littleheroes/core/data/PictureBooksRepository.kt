package com.littleheroes.core.data

import com.littleheroes.core.contract.BookShelf
import com.littleheroes.core.contract.OpenedBook
import com.littleheroes.core.contract.PictureBook
import com.littleheroes.core.contract.PictureBooks
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.mapNotNull
import java.io.IOException
import java.net.URLEncoder

/** Picture books for the kid who is playing. */
data class BookLibrary(
    val shelf: BookShelf,
    /** 1 to 3: the books that fit this kid's reading. */
    val usualLevel: Int,
    val interests: List<String>,
    val blockedTopics: List<String>,
) {
    /** Null for all levels. */
    val level: Int? get() = if (shelf.chosenLevel == null) usualLevel else shelf.chosenLevel?.toIntOrNull()
    val readsAlongOnly: Boolean get() = shelf.chosenReadsAlong ?: (usualLevel == 1)
}

/** [nextPage] is null after the last one. */
data class MoreBooks(val books: List<PictureBook>, val nextPage: Int?)

interface PictureBooksRepository {
    val library: Flow<BookLibrary>

    /** Null for all levels. */
    fun chooseLevel(level: Int?)
    fun chooseReadsAlong(only: Boolean)

    /** Back to the books that fit this kid. The shelf stays. */
    fun chooseUsual()
    suspend fun setSaved(slug: String, saved: Boolean)
    suspend fun opened(book: PictureBook)

    /** More from StoryWeaver, by the filters the kid has now. The server leaves out what isn't for kids. */
    suspend fun more(page: Int): MoreBooks

    /** Tells the parent's safety log that a blocked topic hid books. It never says which. */
    suspend fun hidBooks()
}

/** `pictureBookLibrary` in the kid's profile, as the web saves it. */
internal class HouseholdPictureBooks(private val home: KidHome, private val server: HomeServer, private val safety: StorySafetyLog) : PictureBooksRepository {
    private data class Household(val topics: List<String>, val reached: Map<String, String>)

    private val household: Flow<Pair<String, Household>> = home.forPlayer { path, kid ->
        home.documents.watch(path, "parentSettings", "gameProgress").mapNotNull { seen ->
            // The household always exists on the server, so nothing there means it hasn't loaded.
            val saved = seen.value ?: return@mapNotNull null
            kid to Household(saved["parentSettings"].asFields().toFamilyStories().blockedTopics, saved["gameProgress"].asFields().reachedLevels())
        }
    }

    override val library: Flow<BookLibrary> = combine(home.hero, household) { hero, (kid, family) ->
        BookLibrary(
            shelf = hero[SHELF].asFields().toShelf(),
            usualLevel = PictureBooks.levelFor(
                hero.text("gameDifficulty"), hero.text("readingLevel"), hero["storyProfile"].asFields()?.text("ageBand"), family.reached[kid],
            ),
            interests = PictureBooks.interests((hero["interests"] as? List<*>).orEmpty().filterIsInstance<String>()),
            blockedTopics = family.topics,
        )
    }.distinctUntilChanged()

    override fun chooseLevel(level: Int?) = home.updateHero(mapOf("$SHELF.preferredLevel" to (level?.toString() ?: "all")))
    override fun chooseReadsAlong(only: Boolean) = home.updateHero(mapOf("$SHELF.readAlongOnly" to only))

    // The web takes null for "not chosen" too.
    override fun chooseUsual() = home.updateHero(mapOf("$SHELF.preferredLevel" to null, "$SHELF.readAlongOnly" to null))

    override suspend fun setSaved(slug: String, saved: Boolean) {
        val before = library.first().shelf.saved
        if (saved == slug in before) return
        home.updateHero(mapOf("$SHELF.savedSlugs" to if (saved) (listOf(slug) + before).take(PictureBooks.MAX_SAVED) else before - slug))
    }

    override suspend fun opened(book: PictureBook) {
        val before = library.first().shelf.recent.filter { it.book.slug != book.slug }
        val now = OpenedBook(book, home.now().toEpochMilli())
        home.updateHero(mapOf("$SHELF.recentlyOpened" to (listOf(now) + before).take(PictureBooks.MAX_RECENT).map { it.toSaved() }))
    }

    override suspend fun more(page: Int): MoreBooks {
        val now = library.first()
        val query = buildList {
            add("page=$page")
            now.level?.let { add("level=$it") }
            if (now.readsAlongOnly) add("audioOnly=1")
            if (now.blockedTopics.isNotEmpty()) add("avoidTopics=" + URLEncoder.encode(now.blockedTopics.joinToString(","), "UTF-8"))
        }.joinToString("&")
        val answer = try {
            server.send("/api/storyweaver/books?$query", emptyMap(), null)
        } catch (e: IOException) {
            throw HeroException(Reason.Offline, cause = e)
        }
        val found = parseJsonObject(answer.body.decodeToString()).takeIf { answer.status in 200..299 && it?.get("ok") == true }
            ?: throw HeroException(Reason.Unknown)
        (found["safetyReasons"] as? List<*>).orEmpty().filterIsInstance<String>().let { safety.add(KIND, it) }
        val last = found.number("totalPages")
        val next = maxOf(page, found.number("page")?.toInt() ?: page) + 1
        return MoreBooks(
            (found["books"] as? List<*>).orEmpty().mapNotNull { it.asFields()?.toBook() }.filter { PictureBooks.isAllowed(it, now.blockedTopics) },
            next.takeIf { last == null || it <= last },
        )
    }

    override suspend fun hidBooks() = safety.add(KIND, listOf("avoid-topic"))

    private companion object {
        const val SHELF = "pictureBookLibrary"
        const val KIND = "library-book-filtered"
    }
}

/** What the story filters did, for the parent. The server keeps the log and never gets the words themselves. */
internal class StorySafetyLog(private val home: KidHome) {
    suspend fun add(kind: String, reasons: List<String>) {
        val events = reasons.distinct().take(MAX_EVENTS).map { mapOf("kind" to kind, "reason" to it) }
        if (events.isEmpty()) return
        try {
            home.run("logStorySafety", "events" to events)
        } catch (_: HeroException) {
            // The kid can't do anything about it, and the filter has done its work.
        }
    }

    private companion object {
        const val MAX_EVENTS = 10
    }
}

/** The reading level each kid worked up to in the games, unless a parent turned that off. */
private fun Fields?.reachedLevels(): Map<String, String> = this.orEmpty().mapNotNull { (kid, saved) ->
    val progress = saved.asFields() ?: return@mapNotNull null
    if (progress["autoAdaptive"] == false) return@mapNotNull null
    progress["tiers"].asFields()?.text("reading")?.let { kid to it }
}.toMap()

private fun Fields?.toShelf(): BookShelf {
    val saved = this.orEmpty()
    return BookShelf.tidy(
        BookShelf(
            saved = (saved["savedSlugs"] as? List<*>).orEmpty().filterIsInstance<String>(),
            recent = (saved["recentlyOpened"] as? List<*>).orEmpty().mapNotNull { it.asFields() }.map { OpenedBook(it.toRawBook(), it.number("openedAt") ?: 0) },
            chosenLevel = saved.text("preferredLevel"),
            chosenReadsAlong = saved["readAlongOnly"] as? Boolean,
        ),
    )
}

private fun Fields.toBook(): PictureBook? = PictureBooks.tidy(toRawBook())

private fun Fields.toRawBook(): PictureBook {
    fun names(key: String) = (this[key] as? List<*>).orEmpty().filterIsInstance<String>()
    return PictureBook(
        text("slug").orEmpty(), text("title").orEmpty(), number("level")?.toInt(), text("description").orEmpty(),
        names("authors"), names("illustrators"), text("publisher").orEmpty(), text("cover"), this["hasAudio"] == true,
    )
}

private fun OpenedBook.toSaved(): Fields = mapOf(
    "slug" to book.slug, "title" to book.title, "level" to book.level, "cover" to book.coverUrl.orEmpty(),
    "hasAudio" to book.readsAlong, "openedAt" to at,
)
