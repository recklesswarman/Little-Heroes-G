package com.littleheroes.core.testing

import com.littleheroes.core.contract.BookShelf
import com.littleheroes.core.contract.OpenedBook
import com.littleheroes.core.contract.PictureBook
import com.littleheroes.core.contract.PictureBooks
import com.littleheroes.core.data.BookLibrary
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.MoreBooks
import com.littleheroes.core.data.PictureBooksRepository
import com.littleheroes.core.data.Reason
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update

class FakePictureBooks(private val record: (String) -> Unit) : PictureBooksRepository {
    private val tinku = PictureBooks.starters.first { it.title == "Goodnight, Tinku!" }

    override val library = MutableStateFlow(
        BookLibrary(
            BookShelf(
                saved = listOf(PictureBooks.starters.first { it.title == "The Night the Moon Went Missing" }.slug),
                recent = listOf(OpenedBook(tinku, System.currentTimeMillis() - 24 * 60 * 60 * 1000)),
                chosenLevel = "all",
                chosenReadsAlong = false,
            ),
            usualLevel = 2,
            interests = listOf("space", "dinosaurs"),
            blockedTopics = emptyList(),
        ),
    )

    /** What StoryWeaver has. Null while it can't be reached. */
    var onTheWeb: List<PictureBook>? = listOf(PictureBook("901-a-quiet-kite", "A Quiet Kite", 1, authors = listOf("A. Writer"), publisher = "Pratham Books"))

    private fun shelf(change: (BookShelf) -> BookShelf) = library.update { it.copy(shelf = change(it.shelf)) }

    override fun chooseLevel(level: Int?) {
        record("chooseLevel $level")
        shelf { it.copy(chosenLevel = level?.toString() ?: "all") }
    }

    override fun chooseReadsAlong(only: Boolean) {
        record("chooseReadsAlong $only")
        shelf { it.copy(chosenReadsAlong = only) }
    }

    override fun chooseUsual() {
        record("chooseUsual")
        shelf { it.copy(chosenLevel = null, chosenReadsAlong = null) }
    }

    override suspend fun setSaved(slug: String, saved: Boolean) {
        record("setSaved $slug $saved")
        shelf { it.copy(saved = if (saved) listOf(slug) + it.saved else it.saved - slug) }
    }

    override suspend fun opened(book: PictureBook) {
        record("opened ${book.slug}")
        shelf { shelf -> shelf.copy(recent = listOf(OpenedBook(book, System.currentTimeMillis())) + shelf.recent.filter { it.book.slug != book.slug }) }
    }

    override suspend fun more(page: Int): MoreBooks {
        record("more $page")
        return MoreBooks(onTheWeb ?: throw HeroException(Reason.Offline), nextPage = null)
    }

    override suspend fun hidBooks() = record("hidBooks")
}
