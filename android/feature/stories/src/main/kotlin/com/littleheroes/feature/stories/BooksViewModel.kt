package com.littleheroes.feature.stories

import androidx.annotation.StringRes
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.contract.OpenedBook
import com.littleheroes.core.contract.PictureBook
import com.littleheroes.core.contract.PictureBooks
import com.littleheroes.core.data.BookLibrary
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.PictureBooksRepository
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** A book on the kid's own shelf. [openedAt] is null for a saved one. */
internal data class ShelfBook(val book: PictureBook, val openedAt: Long?)

internal data class BooksState(
    val library: BookLibrary,
    val books: List<PictureBook>,
    val shelf: List<ShelfBook>,
    /** Only books about what the kid likes. */
    val onlyInterests: Boolean,
    /** A topic the parent blocked hides some books. */
    val someHidden: Boolean,
    val found: FoundBooks,
)

/** What "More books" brought so far, for one choice of level and reading along. */
internal data class FoundBooks(
    val books: List<PictureBook> = emptyList(),
    val nextPage: Int? = 1,
    val loading: Boolean = false,
    @param:StringRes val problem: Int? = null,
)

internal class BooksViewModel(private val repository: PictureBooksRepository) : ViewModel() {
    private val onlyInterests = MutableStateFlow(false)
    private val found = MutableStateFlow(FoundBooks())
    private var asking: Job? = null
    private var hasTold = false

    val state: StateFlow<BooksState?> = combine(repository.library, onlyInterests, found) { library, only, more ->
        booksState(library, only, more).also { if (it.someHidden) tellParents() }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    /** Once a visit. The server counts the same thing once a day. */
    private fun tellParents() {
        if (hasTold) return
        hasTold = true
        viewModelScope.launch { repository.hidBooks() }
    }

    fun level(level: Int?) = filter { repository.chooseLevel(level) }
    fun readsAlong(only: Boolean) = filter { repository.chooseReadsAlong(only) }
    fun interests(only: Boolean) = onlyInterests.update { only }
    fun usual() {
        onlyInterests.value = false
        filter { repository.chooseUsual() }
    }

    /** Pages are counted per filter, so a new one starts over. */
    private fun filter(change: () -> Unit) {
        asking?.cancel()
        found.value = FoundBooks()
        change()
    }

    fun save(slug: String, saved: Boolean) {
        viewModelScope.launch { repository.setSaved(slug, saved) }
    }

    fun opened(book: PictureBook) {
        viewModelScope.launch { repository.opened(book) }
    }

    fun more() {
        val page = found.value.nextPage ?: return
        if (found.value.loading) return
        found.update { it.copy(loading = true, problem = null) }
        asking = viewModelScope.launch {
            try {
                val more = repository.more(page)
                found.update { FoundBooks((it.books + more.books).distinctBy(PictureBook::slug), more.nextPage) }
            } catch (_: HeroException) {
                found.update { it.copy(loading = false, problem = R.string.books_more_failed) }
            }
        }
    }
}

internal fun booksState(library: BookLibrary, onlyInterests: Boolean, found: FoundBooks): BooksState {
    val all = (PictureBooks.starters + found.books).distinctBy { it.slug }
    val known = (library.shelf.recent.map(OpenedBook::book) + all).associateBy { it.slug }
    val allowed = all.filter { PictureBooks.isAllowed(it, library.blockedTopics) }
    val (liked, others) = allowed
        .filter { (library.level == null || it.level == library.level) && (it.readsAlong || !library.readsAlongOnly) }
        .partition { PictureBooks.isAbout(it, library.interests) }
    val saved = library.shelf.saved.map { slug -> ShelfBook(known[slug] ?: PictureBook(slug, PictureBooks.titleFrom(slug)), null) }
    val shelf = (saved + library.shelf.recent.map { ShelfBook(known.getValue(it.book.slug), it.at) }).distinctBy { it.book.slug }
    val shown = shelf.filter { PictureBooks.isAllowed(it.book, library.blockedTopics) }
    return BooksState(
        library = library,
        books = if (onlyInterests && library.interests.isNotEmpty()) liked else liked + others,
        shelf = shown,
        onlyInterests = onlyInterests,
        someHidden = allowed.size < all.size || shown.size < shelf.size,
        found = found,
    )
}
