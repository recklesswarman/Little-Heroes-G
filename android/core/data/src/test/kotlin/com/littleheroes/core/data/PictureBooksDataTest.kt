package com.littleheroes.core.data

import com.littleheroes.core.contract.PictureBook
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.IOException

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class PictureBooksDataTest {
    private val asked = mutableListOf<Pair<String, Map<String, String>>>()
    private var answer: () -> ServerAnswer = { throw IOException("offline") }

    private fun TestScope.home(kid: Fields = emptyMap(), vararg household: Pair<String, Any?>) =
        Setup(this, homeServer = HomeServer { path, headers, _ ->
            asked += path to headers
            answer()
        }).apply {
            documents.put(HOME, *household)
            documents.saved.value += "$HOME/heroes/hero_1" to mapOf("name" to "Juniper") + kid
            services.kid // The kids' side starts when it is first asked for.
            runCurrent()
        }

    private fun Setup.shelf() = documents.saved.value.getValue("$HOME/heroes/hero_1")["pictureBookLibrary"].asFields().orEmpty()
    private val Setup.books get() = services.kid.pictureBooks
    private val kite = PictureBook("7-kite", "Kite", 1, readsAlong = true)

    @Test
    fun `without choices a kid gets the books that fit their reading`() = runTest {
        val beginner = home(mapOf("readingLevel" to "pre_reader", "interests" to listOf("Space!", 4)), "parentSettings" to mapOf("restrictedTopics" to listOf("Spiders")))
        val library = beginner.books.library.first()
        assertEquals(1, library.level)
        assertTrue(library.readsAlongOnly)
        assertEquals(listOf("Space"), library.interests)
        assertEquals(listOf("spiders"), library.blockedTopics)
    }

    @Test
    fun `the level they reached in games counts unless a parent turned that off`() = runTest {
        fun progress(on: Boolean) = "gameProgress" to mapOf("hero_1" to mapOf("autoAdaptive" to on, "tiers" to mapOf("reading" to "hard")))
        assertEquals(3, home(emptyMap(), progress(true)).books.library.first().level)
        assertEquals(2, home(emptyMap(), progress(false)).books.library.first().level)
    }

    @Test
    fun `choices are kept in the kid's profile`() = runTest {
        val setup = home()
        setup.books.chooseLevel(3)
        setup.books.chooseReadsAlong(true)
        setup.books.setSaved("7-kite", true)
        setup.books.opened(kite)
        runCurrent()
        assertEquals("3", setup.shelf()["preferredLevel"])
        assertEquals(true, setup.shelf()["readAlongOnly"])
        assertEquals(listOf("7-kite"), setup.shelf()["savedSlugs"])
        val library = setup.books.library.first()
        assertEquals("Kite", library.shelf.recent.single().book.title)
        setup.books.chooseLevel(null)
        runCurrent()
        assertNull(setup.books.library.first().level)
        setup.books.chooseUsual()
        setup.books.setSaved("7-kite", false)
        runCurrent()
        assertEquals(2, setup.books.library.first().level)
        assertEquals(emptyList<String>(), setup.books.library.first().shelf.saved)
    }

    @Test
    fun `more books are asked for by the kid's filters and checked again`() = runTest {
        val setup = home(mapOf("pictureBookLibrary" to mapOf("preferredLevel" to "1", "readAlongOnly" to true)), "parentSettings" to mapOf("storyControls" to mapOf("avoidTopics" to listOf("big storm"))))
        answer = {
            ServerAnswer(
                200,
                """{"ok":true,"page":4,"totalPages":9,"safetyReasons":["avoid-topic","blocked-term"],"books":[
                {"slug":"7-kite","title":"Kite","level":1,"hasAudio":true},{"slug":"8-the-big-storm","title":"Wind"},{"slug":"bad","title":"Bad"}]}""".encodeToByteArray(),
            )
        }
        val more = setup.books.more(2)
        assertEquals(listOf(kite), more.books)
        assertEquals(5, more.nextPage)
        assertEquals("/api/storyweaver/books?page=2&level=1&audioOnly=1&avoidTopics=big+storm" to emptyMap<String, String>(), asked.single())
        assertEquals(
            mapOf("heroId" to "hero_1", "events" to listOf("avoid-topic", "blocked-term").map { mapOf("kind" to "library-book-filtered", "reason" to it) }),
            setup.server.last("logStorySafety").args - "deviceId",
        )
    }

    @Test
    fun `without a connection the shelf still works`() = runTest {
        val setup = home()
        try {
            setup.books.more(1)
            fail("Expected an error")
        } catch (e: HeroException) {
            assertEquals(Reason.Offline, e.reason)
        }
        setup.server.answer = { throw IOException("offline") }
        setup.books.hidBooks()
        assertFalse(setup.books.library.first().readsAlongOnly)
    }
}
