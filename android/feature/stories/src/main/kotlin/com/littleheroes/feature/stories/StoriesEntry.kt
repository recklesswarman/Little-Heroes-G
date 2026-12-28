package com.littleheroes.feature.stories

import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidEntry
import com.littleheroes.core.kid.KidPlace

private const val BOOKS = "books"
private const val BOOK = "book/"
private const val STORY = "story/"
private const val MAKE = "make"
private const val TELL = "tell"

internal val makePlace = KidPlace(KidArea.Stories, MAKE)
internal val tellPlace = KidPlace(KidArea.Stories, TELL)
internal val booksPlace = KidPlace(KidArea.Stories, BOOKS)
internal fun bookPlace(slug: String) = KidPlace(KidArea.Stories, BOOK + slug)
internal fun storyPlace(id: String) = KidPlace(KidArea.Stories, STORY + id)

/** Bedtime stories and picture books. Not ready until stories can be made and read too. */
val storiesEntry = KidEntry(ready = false, fullScreen = { it != null && it != BOOKS && it != MAKE }) { scope, detail ->
    when {
        detail == null -> StoriesScreen(scope)
        detail == MAKE -> MakeStoryScreen(scope)
        detail == TELL -> TellStoryScreen(scope)
        detail.startsWith(STORY) -> SavedStoryScreen(scope, detail.removePrefix(STORY))
        detail.startsWith(BOOK) -> BookScreen(scope, detail.removePrefix(BOOK))
        else -> BooksScreen(scope)
    }
}
