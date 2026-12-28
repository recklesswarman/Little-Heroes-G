package com.littleheroes.feature.stories

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridItemSpanScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.contract.PictureBook
import com.littleheroes.core.contract.PictureBooks
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.design.kidIcon
import com.littleheroes.core.kid.KidPage
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.pictures.KidCards
import com.littleheroes.core.pictures.WebPicture
import com.littleheroes.core.pictures.softEnd
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit

internal val bookmark by lazy { kidIcon("M7 4h10v16l-5-4-5 4z") }
internal val bookmarkOn by lazy { kidIcon(filled = listOf("M7 4h10v16l-5-4-5 4z")) }
internal val openBook by lazy { kidIcon("M4 5c3-1 6 0 8 2 2-2 5-3 8-2v13c-3-1-6 0-8 2-2-2-5-3-8-2zM12 7v13") }
private val sparkle by lazy { kidIcon(filled = listOf("M12 4l2 6 6 2-6 2-2 6-2-6-6-2 6-2z")) }

/** Free picture books from StoryWeaver. */
@Composable
internal fun BooksScreen(scope: KidScope) {
    val model = viewModel { BooksViewModel(scope.services.kid.pictureBooks) }
    val state by model.state.collectAsStateWithLifecycle()
    KidPage(scope, stringResource(R.string.books_title)) {
        val now = state
        if (now == null) {
            val words = stringResource(R.string.books_loading)
            Box(Modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator(Modifier.semantics { contentDescription = words }) }
        } else {
            Library(now, model, onOpen = { model.opened(it); scope.nav.open(bookPlace(it.slug)) })
        }
    }
}

@Composable
private fun Library(state: BooksState, model: BooksViewModel, onOpen: (PictureBook) -> Unit) {
    val whole: (LazyGridItemSpanScope.() -> GridItemSpan) = { GridItemSpan(maxLineSpan) }
    val scroll = rememberLazyGridState()
    LazyVerticalGrid(
        GridCells.Adaptive(232.dp),
        Modifier.fillMaxSize().then(if (isPhoneWindow()) Modifier.softEnd(scroll) else Modifier),
        scroll,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item(span = whole) { Filters(state, model) }
        if (state.shelf.isNotEmpty()) item(span = whole) { Shelf(state.shelf, onOpen) }
        if (state.books.isEmpty()) item(span = whole) { NoBooks(state, model) }
        items(state.books, key = { it.slug }) { book ->
            BookCard(
                book, isSaved = book.slug in state.library.shelf.saved, isForYou = PictureBooks.isAbout(book, state.library.interests),
                onSave = { model.save(book.slug, it) }, onOpen = { onOpen(book) },
            )
        }
        item(span = whole) { Credits(state.found, model::more) }
    }
}

@Composable
private fun Filters(state: BooksState, model: BooksViewModel) {
    val library = state.library
    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Choice(stringResource(R.string.books_all), library.level == null) { model.level(null) }
        listOf(R.string.books_level_1, R.string.books_level_2, R.string.books_level_3).forEachIndexed { index, name ->
            Choice(stringResource(name), library.level == index + 1) { model.level(index + 1) }
        }
        Choice(stringResource(R.string.books_reads_along), library.readsAlongOnly, KidIcons.Speaker) { model.readsAlong(!library.readsAlongOnly) }
        if (library.interests.isNotEmpty()) {
            val names = library.interests.take(2)
            val words = if (names.size == 2) stringResource(R.string.books_two_interests, names[0], names[1]) else names[0]
            Choice(words.replaceFirstChar(Char::uppercase), state.onlyInterests, sparkle) { model.interests(!state.onlyInterests) }
        }
    }
}

@Composable
internal fun Choice(text: String, isOn: Boolean, icon: ImageVector? = null, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        selected = isOn, onClick = onClick, shape = CircleShape,
        color = if (isOn) colors.tertiary else colors.surfaceContainer, contentColor = if (isOn) colors.onTertiary else colors.onSurface,
    ) {
        Row(Modifier.heightIn(min = 48.dp).padding(horizontal = 18.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            if (icon != null) Icon(icon, null, Modifier.size(20.dp))
            Text(text, style = KidType.card.copy(fontSize = 17.sp))
        }
    }
}

@Composable
private fun Shelf(shelf: List<ShelfBook>, onOpen: (PictureBook) -> Unit) {
    if (isPhoneWindow()) {
        // Nothing moves sideways on a phone.
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(stringResource(R.string.books_shelf), style = KidType.card)
            BoxWithConstraints {
                val card = @Composable { one: ShelfBook -> ShelfCard(one, 2, Modifier.fillMaxWidth()) { onOpen(one.book) } }
                if (maxWidth >= 480.dp) KidCards(shelf, 220.dp, gap = 8.dp) { card(it) }
                else Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { shelf.forEach { card(it) } }
            }
        }
        return
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        Text(stringResource(R.string.books_shelf), style = KidType.card)
        Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(10.dp)) {
            shelf.forEach { ShelfCard(it, 1) { onOpen(it.book) } }
        }
    }
}

@Composable
private fun ShelfCard(one: ShelfBook, titleLines: Int, modifier: Modifier = Modifier, onOpen: () -> Unit) {
    val (book, openedAt) = one
    Surface(onOpen, modifier, shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.surfaceContainer) {
        Row(Modifier.padding(6.dp).padding(end = 10.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            Cover(book, Modifier.size(width = 48.dp, height = 52.dp).clip(RoundedCornerShape(10.dp)))
            Column(Modifier.widthIn(max = 340.dp)) {
                Text(book.title, style = KidType.card.copy(fontSize = 16.sp), maxLines = titleLines, overflow = TextOverflow.Ellipsis)
                Text(if (openedAt == null) stringResource(R.string.books_saved) else openedWords(openedAt), style = KidType.body.copy(fontSize = 15.sp), color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun openedWords(at: Long): String {
    val zone = ZoneId.systemDefault()
    val days = if (at <= 0) Long.MAX_VALUE else ChronoUnit.DAYS.between(Instant.ofEpochMilli(at).atZone(zone).toLocalDate(), LocalDate.now(zone))
    return stringResource(
        when {
            days <= 0 -> R.string.books_read_today
            days == 1L -> R.string.books_read_yesterday
            else -> R.string.books_read_before
        },
    )
}

@Composable
private fun BookCard(book: PictureBook, isSaved: Boolean, isForYou: Boolean, onSave: (Boolean) -> Unit, onOpen: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(shape = MaterialTheme.shapes.large, color = colors.surfaceContainer) {
        Column {
            Box {
                Cover(book, Modifier.fillMaxWidth().aspectRatio(4f / 3f))
                val saved = stringResource(if (isSaved) R.string.books_take_off else R.string.books_put_on, book.title)
                Surface(
                    checked = isSaved, onCheckedChange = onSave,
                    modifier = Modifier.align(Alignment.TopEnd).padding(8.dp).size(48.dp).semantics { contentDescription = saved },
                    shape = CircleShape, color = colors.surfaceContainerLowest, contentColor = if (isSaved) colors.secondary else colors.onSurface,
                ) { Box(contentAlignment = Alignment.Center) { Icon(if (isSaved) bookmarkOn else bookmark, null, Modifier.size(24.dp)) } }
            }
            Column(Modifier.padding(12.dp), Arrangement.spacedBy(6.dp)) {
                Text(book.title, style = KidType.card, minLines = 2, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    val small = KidType.body.copy(fontSize = 15.sp)
                    book.level?.let { Text(stringResource(R.string.books_level, it), style = small, color = colors.tertiary) }
                    if (isForYou) Text(stringResource(R.string.books_for_you), style = small, color = colors.primary)
                    if (book.readsAlong) Text(stringResource(R.string.books_reads_along), style = small, color = colors.secondary)
                }
                // The license asks for the names of everyone who made the book.
                Text(book.credits(), style = KidType.body.copy(fontSize = 15.sp, lineHeight = 20.sp), color = colors.onSurfaceVariant, minLines = 3)
                val open = stringResource(R.string.books_open_this, book.title)
                Surface(onOpen, Modifier.fillMaxWidth().semantics { contentDescription = open }, shape = CircleShape, color = colors.surfaceContainerHighest, contentColor = colors.onSurface) {
                    Box(Modifier.heightIn(min = 48.dp), Alignment.Center) { Text(stringResource(R.string.books_open), style = KidType.card.copy(fontSize = 17.sp)) }
                }
            }
        }
    }
}

@Composable
private fun Cover(book: PictureBook, modifier: Modifier) {
    val colors = MaterialTheme.colorScheme
    Box(modifier.background(colors.surfaceContainerHighest), Alignment.Center) {
        // Until the picture is there, or without a connection.
        Icon(openBook, null, Modifier.fillMaxSize(0.4f), tint = colors.onSurfaceVariant)
        book.coverUrl?.let { WebPicture(it, null, Modifier.fillMaxSize(), ContentScale.Crop) }
    }
}

@Composable
internal fun PictureBook.credits(): String {
    val writers = authors.joinToString(stringResource(R.string.books_and))
    val painters = illustrators.joinToString(stringResource(R.string.books_and))
    val people = when {
        writers.isEmpty() -> stringResource(R.string.books_by_nobody)
        painters.isEmpty() -> stringResource(R.string.books_words_by, writers)
        painters == writers -> stringResource(R.string.books_both_by, writers)
        else -> stringResource(R.string.books_words_and_pictures_by, writers, painters)
    }
    return if (publisher.isEmpty()) people else "$people $publisher."
}

@Composable
private fun NoBooks(state: BooksState, model: BooksViewModel) {
    Column(Modifier.fillMaxWidth().padding(32.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
        Text(stringResource(R.string.books_none), style = KidType.section)
        val detail = when {
            !state.someHidden -> R.string.books_none_detail
            state.found.nextPage != null -> R.string.books_none_hidden
            else -> R.string.books_none_hidden_all
        }
        Text(stringResource(detail), style = KidType.body, color = MaterialTheme.colorScheme.onSurfaceVariant)
        SmallButton(stringResource(R.string.books_usual), model::usual)
    }
}

@Composable
private fun Credits(found: FoundBooks, onMore: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        found.problem?.let {
            Text(stringResource(it), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = KidType.body, color = colors.secondary)
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            Text(stringResource(R.string.books_license), Modifier.weight(1f), style = KidType.body.copy(fontSize = 15.sp), color = colors.onSurfaceVariant)
            if (found.nextPage != null) SmallButton(stringResource(if (found.loading) R.string.books_looking else R.string.books_more), onMore, enabled = !found.loading)
        }
    }
}

@Composable
internal fun SmallButton(
    text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, isMain: Boolean = false, icon: ImageVector? = null,
) {
    val colors = MaterialTheme.colorScheme
    Surface(
        onClick, modifier, enabled, CircleShape,
        color = if (isMain) colors.primary else colors.surfaceContainerHighest, contentColor = if (isMain) colors.onPrimary else colors.onSurface,
    ) {
        Row(Modifier.heightIn(min = 52.dp).padding(horizontal = 22.dp), Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
            if (icon != null) Icon(icon, null, Modifier.size(22.dp))
            Text(text, style = KidType.card)
        }
    }
}
