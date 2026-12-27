package com.littleheroes.feature.stories

import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidEntry
import com.littleheroes.core.kid.KidPlace

private const val BOOKS = "books"
private const val BOOK = "book/"

internal val booksPlace = KidPlace(KidArea.Stories, BOOKS)
internal fun bookPlace(slug: String) = KidPlace(KidArea.Stories, BOOK + slug)

/** Bedtime stories and picture books. Not ready until stories can be made and read too. */
val storiesEntry = KidEntry(ready = false, fullScreen = { it?.startsWith(BOOK) == true }) { scope, detail ->
    if (detail?.startsWith(BOOK) == true) BookScreen(scope, detail.removePrefix(BOOK)) else BooksScreen(scope)
}
