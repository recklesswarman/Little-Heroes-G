package com.littleheroes.feature.stories

import android.content.Context
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.WebView
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.littleheroes.core.contract.PictureBook
import com.littleheroes.core.contract.PictureBooks
import com.littleheroes.core.data.BookLibrary
import com.littleheroes.core.design.KidEmpty
import com.littleheroes.core.design.KidIconButton
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidScope
import kotlinx.coroutines.launch

/** One picture book, in a web view that can't go anywhere else. */
@Composable
internal fun BookScreen(scope: KidScope, slug: String) {
    val books = scope.services.kid.pictureBooks
    val library by remember(books) { books.library }.collectAsStateWithLifecycle(null)
    val saving = rememberCoroutineScope()
    val now = library
    Column(Modifier.fillMaxSize().safeDrawingPadding().padding(if (isPhoneWindow()) 12.dp else 24.dp), Arrangement.spacedBy(if (isPhoneWindow()) 10.dp else 16.dp)) {
        val book = now?.find(slug)
        BookHeader(
            book?.title.orEmpty(), isSaved = now != null && slug in now.shelf.saved, scope.nav::back,
            onSave = { saved -> saving.launch { books.setSaved(slug, saved) } },
        )
        when {
            now == null || book == null -> Opening()
            // A parent may have blocked its topic since it was put on the shelf.
            !PictureBooks.isAllowed(book, now.blockedTopics) ->
                KidEmpty(stringResource(R.string.book_put_away), stringResource(R.string.book_put_away_detail), Modifier.fillMaxSize())
            else -> Book(scope, remember(slug) { book })
        }
    }
}

/** Tapping a book notes it as opened, with its details. Null for the moment that takes. */
private fun BookLibrary.find(slug: String): PictureBook? =
    (PictureBooks.starters + shelf.recent.map { it.book }).find { it.slug == slug }

@Composable
private fun BookHeader(title: String, isSaved: Boolean, onBack: () -> Unit, onSave: (Boolean) -> Unit) {
    val colors = MaterialTheme.colorScheme
    val isPhone = isPhoneWindow()
    Row(horizontalArrangement = Arrangement.spacedBy(if (isPhone) 10.dp else 14.dp), verticalAlignment = Alignment.CenterVertically) {
        KidIconButton(KidIcons.Back, stringResource(R.string.book_back), onBack, Modifier.size(if (isPhone) 48.dp else 56.dp), color = colors.onSurface, background = colors.surfaceContainerHighest)
        Column(Modifier.weight(1f)) {
            Text(title, Modifier.semantics { heading() }, style = KidType.section.copy(fontSize = if (isPhone) 18.sp else 22.sp, lineHeight = if (isPhone) 22.sp else KidType.section.lineHeight), maxLines = 2, overflow = TextOverflow.Ellipsis)
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(KidIcons.Lock, null, Modifier.size(18.dp), tint = colors.onSurfaceVariant)
                Text(stringResource(R.string.book_locked), style = KidType.body, color = colors.onSurfaceVariant)
            }
        }
        val words = stringResource(if (isSaved) R.string.books_take_off else R.string.books_put_on, title)
        Surface(
            checked = isSaved, onCheckedChange = onSave, modifier = Modifier.semantics { contentDescription = words }, shape = CircleShape,
            color = if (isSaved) colors.secondary else colors.surfaceContainerHighest, contentColor = if (isSaved) colors.onSecondary else colors.onSurface,
        ) {
            Row(Modifier.heightIn(min = if (isPhone) 48.dp else 56.dp).padding(horizontal = if (isPhone) 12.dp else 20.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                Icon(if (isSaved) bookmarkOn else bookmark, null, Modifier.size(22.dp))
                Text(stringResource(if (isSaved) R.string.books_saved else R.string.books_save), style = KidType.card)
            }
        }
    }
}

private enum class Page { Opening, Open, Failed }

@Composable
private fun Book(scope: KidScope, book: PictureBook) {
    var attempt by remember { mutableIntStateOf(0) }
    val online by scope.services.kid.online.collectAsStateWithLifecycle()
    key(attempt) {
        // A book that is already open stays open when the connection drops.
        var page by remember { mutableStateOf(if (online) Page.Opening else Page.Failed) }
        Box(Modifier.fillMaxSize().clip(MaterialTheme.shapes.large)) {
            if (page == Page.Failed) {
                Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.surfaceContainer) {
                    KidEmpty(stringResource(R.string.book_offline), stringResource(R.string.book_offline_detail)) {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            SmallButton(stringResource(R.string.book_try_again), { attempt++ }, isMain = true)
                            SmallButton(stringResource(R.string.book_saved_stories), { scope.nav.open(KidArea.Stories) })
                        }
                    }
                }
            } else {
                OneBook(book, onFailed = { page = Page.Failed }, onOpened = { page = Page.Open })
                if (page == Page.Opening) Opening()
            }
        }
    }
}

@Composable
private fun OneBook(book: PictureBook, onFailed: () -> Unit, onOpened: () -> Unit) {
    var view by remember { mutableStateOf<WebView?>(null) }
    AndroidView(
        factory = { context -> bookView(context).also { it.openOnly(book, onFailed, onOpened); view = it } },
        modifier = Modifier.fillMaxSize(),
        onRelease = { it.destroy() },
    )
    // A book that reads along falls silent when the kid leaves the app.
    LifecycleResumeEffect(view) {
        view?.onResume()
        onPauseOrDispose { view?.onPause() }
    }
}

/** Without a size of its own, a WebView tells its page that it is 0 high, and the book may stay empty. */
internal fun bookView(context: Context) = WebView(context).apply {
    layoutParams = ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT)
}

@Composable
private fun Opening() {
    val words = stringResource(R.string.book_opening)
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.surfaceContainer, shape = MaterialTheme.shapes.large) {
        Box(contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.semantics { contentDescription = words }) }
    }
}
