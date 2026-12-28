package com.littleheroes.feature.stories

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.SavedStory
import com.littleheroes.core.design.KidEmpty
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.design.kidIcon
import com.littleheroes.core.kid.KidPage
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.pictures.KidTab
import com.littleheroes.core.pictures.KidTabs
import com.littleheroes.core.pictures.softEnd
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private const val STAR = "M12 3.500l2.600 5.400 5.900.8-4.300 4.100 1 5.900L12 16.900l-5.200 2.800 1-5.900L3.500 9.700l5.900-.8z"
private val music by lazy { kidIcon("M4.700 17.500a2.800 2.800 0 1 0 5.600 0a2.800 2.800 0 1 0 -5.600 0", "M14.700 15.500a2.800 2.800 0 1 0 5.600 0a2.800 2.800 0 1 0 -5.600 0", "M10.300 17.500V6l10-2v11.500") }
private val plus by lazy { kidIcon("M12 5v14M5 12h14", stroke = 2.5f) }
private val star by lazy { kidIcon(STAR) }
private val starOn by lazy { kidIcon(filled = listOf(STAR)) }

internal enum class StoriesTab { Tonight, Saved }

/** Tonight's steps to bed, and the stories a kid heard before. */
@Composable
internal fun StoriesScreen(scope: KidScope) {
    val book = scope.services.kid.storybook
    val stories by remember(book) { book.saved }.collectAsStateWithLifecycle(null)
    val model = storyModel(scope)
    val isPhone = isPhoneWindow()
    KidPage(scope, stringResource(R.string.stories_title), actions = { if (isPhone) LullabyButton() }) {
        FlowRow(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Arrangement.spacedBy(10.dp), itemVerticalAlignment = Alignment.CenterVertically) {
            KidTabs(
                listOf(
                    KidTab(StoriesTab.Tonight, stringResource(R.string.stories_tonight), R.drawable.stories_moon),
                    KidTab(StoriesTab.Saved, stories?.let { stringResource(R.string.stories_saved, it.size) } ?: stringResource(R.string.books_saved), R.drawable.stories_book),
                ),
                model.tab, { model.tab = it }, if (isPhone) Modifier else Modifier.padding(end = 10.dp).widthIn(max = 412.dp),
            )
            if (!isPhone) LullabyButton()
        }
        when (model.tab) {
            StoriesTab.Tonight -> TonightPage(scope)
            StoriesTab.Saved -> SavedStories(scope, model, stories)
        }
    }
}

@Composable
internal fun Loading() {
    val words = stringResource(R.string.stories_loading)
    Box(Modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator(Modifier.semantics { contentDescription = words }) }
}

/** It plays on while the kid looks around here, and stops when they leave. */
@Composable
internal fun LullabyButton(isQuiet: Boolean = false) {
    val lullaby = LocalLullaby.current
    val model = viewModel { LullabyModel(lullaby) }
    val isOn by model.isOn.collectAsStateWithLifecycle()
    SideEffect { model.isQuiet.value = isQuiet }
    LifecycleResumeEffect(model) { onPauseOrDispose { model.stop() } }
    val colors = MaterialTheme.colorScheme
    Surface(
        checked = isOn, onCheckedChange = { model.toggle() }, shape = RoundedCornerShape(24.dp),
        color = if (isOn) colors.tertiary else colors.surfaceContainerHighest, contentColor = if (isOn) colors.onTertiary else colors.onSurface,
    ) {
        val isPhone = isPhoneWindow()
        Row(Modifier.heightIn(min = if (isPhone) 48.dp else 56.dp).padding(horizontal = if (isPhone) 14.dp else 20.dp), Arrangement.spacedBy(9.dp), Alignment.CenterVertically) {
            Icon(music, null, Modifier.size(22.dp))
            Text(stringResource(if (isOn) R.string.stories_lullaby_on else R.string.stories_lullaby), style = KidType.card.copy(fontSize = 17.sp))
        }
    }
}

@Composable
private fun ColumnScope.SavedStories(scope: KidScope, model: StoryModel, all: List<SavedStory>?) {
    val book = scope.services.kid.storybook
    var onlyFavorites by rememberSaveable { mutableStateOf(false) }
    if (all == null) return Loading()
    val favorites = all.filter { it.isFavorite }
    val isPhone = isPhoneWindow()
    val ways = @Composable {
        FlowRow(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Arrangement.spacedBy(10.dp)) {
            Row(Modifier.padding(end = 10.dp), Arrangement.spacedBy(10.dp)) {
                Choice(stringResource(R.string.saved_all, all.size), !onlyFavorites) { onlyFavorites = false }
                Choice(stringResource(R.string.saved_favorites, favorites.size), onlyFavorites) { onlyFavorites = true }
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                SmallButton(stringResource(R.string.books_title), { scope.nav.open(booksPlace) }, icon = openBook)
                SmallButton(stringResource(R.string.saved_new), { scope.nav.open(makePlace) }, isMain = true, icon = plus)
            }
        }
    }
    val shown = if (onlyFavorites) favorites else all
    if (!isPhone || shown.isEmpty()) ways()
    if (shown.isEmpty()) {
        KidEmpty(
            stringResource(if (onlyFavorites) R.string.saved_no_favorites else R.string.saved_none),
            stringResource(if (onlyFavorites) R.string.saved_no_favorites_detail else R.string.saved_none_detail),
            Modifier.fillMaxSize(), icon = openBook,
        )
    } else {
        val scroll = rememberLazyGridState()
        LazyVerticalGrid(GridCells.Adaptive(300.dp), Modifier.fillMaxSize().then(if (isPhone) Modifier.softEnd(scroll) else Modifier), scroll, horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            if (isPhone) item(span = { GridItemSpan(maxLineSpan) }) { ways() }
            items(shown, key = { it.id }) { story ->
                StoryCard(story, onFavorite = { book.setFavorite(story, it) }, onContinue = { model.goOnFrom(story); scope.nav.open(makePlace) }, onRead = { scope.nav.open(storyPlace(story.id)) })
            }
        }
    }
}

@Composable
private fun StoryCard(story: SavedStory, onFavorite: (Boolean) -> Unit, onContinue: () -> Unit, onRead: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val place = StoryPlace.of(story.placeId)
    Surface(shape = MaterialTheme.shapes.large, color = colors.surfaceContainer) {
        Column {
            Box {
                Scene(place, Modifier.fillMaxWidth().height(126.dp), story.chapters.firstNotNullOfOrNull { it.pictureUrl })
                FavoriteButton(story, onFavorite, Modifier.align(Alignment.TopEnd).padding(8.dp))
                SceneLabel(stringResource(place.title), Modifier.align(Alignment.BottomStart).padding(10.dp))
            }
            Column(Modifier.padding(12.dp), Arrangement.spacedBy(6.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(story.title, Modifier.weight(1f), style = KidType.card, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    story.savedAt?.let { Text(it.shortDate(), style = KidType.body.copy(fontSize = 15.sp), color = colors.onSurfaceVariant) }
                }
                story.sticker?.let {
                    Text("${it.emoji}  ${it.name}", style = KidType.body.copy(fontSize = 16.sp), color = colors.secondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                val read = stringResource(R.string.saved_read_this, story.title)
                val goOn = stringResource(R.string.saved_continue_this, story.title)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SmallButton(stringResource(R.string.saved_continue), onContinue, Modifier.weight(1f).semantics { contentDescription = goOn })
                    SmallButton(stringResource(R.string.saved_read), onRead, Modifier.weight(1f).semantics { contentDescription = read }, isMain = true)
                }
            }
        }
    }
}

internal fun Instant.shortDate(): String = DateTimeFormatter.ofPattern("MMM d").format(atZone(ZoneId.systemDefault()))

@Composable
internal fun FavoriteButton(story: SavedStory, onChange: (Boolean) -> Unit, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    val words = stringResource(if (story.isFavorite) R.string.saved_unfavorite else R.string.saved_favorite, story.title)
    Surface(
        checked = story.isFavorite, onCheckedChange = onChange, modifier = modifier.size(48.dp).semantics { contentDescription = words }, shape = CircleShape,
        color = colors.surfaceContainerLowest, contentColor = if (story.isFavorite) colors.secondary else colors.onSurface,
    ) { Box(contentAlignment = Alignment.Center) { Icon(if (story.isFavorite) starOn else star, null, Modifier.size(24.dp)) } }
}
