package com.littleheroes.feature.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import coil3.compose.AsyncImage
import com.littleheroes.core.contract.BrushingSongs
import com.littleheroes.core.contract.BrushingSongs.Song
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.SongSettings
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.SideButton

/** The YouTube songs that play while a kid brushes. */
@Composable
fun BrushingSongsPage(services: HeroServices, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val model = viewModel { SongsViewModel(services) }
    val state by model.state.collectAsStateWithLifecycle()
    SettingsPage(stringResource(R.string.songs_title), onBack, modifier) {
        val settings = state.shown
        if (settings == null) {
            Panel { NotReady(state.saved, model::retry) }
            return@SettingsPage
        }
        Panel { Video(settings, enabled = !state.busy, model::showVideo, model::showSmall, model::setIntro) }
        AddSong(state, isFull = settings.songs.size >= BrushingSongs.MAX_SONGS, model::type, model::add)
        SongList(settings.songs, enabled = !state.busy, model::remove, model::restoreStarters)
        Hint(stringResource(R.string.songs_random))
        Hint(stringResource(R.string.songs_restricted))
    }
}

private val INTRO_CHOICES = listOf(0, 5, 10, 15)

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Video(settings: SongSettings, enabled: Boolean, onShow: (Boolean) -> Unit, onSmall: (Boolean) -> Unit, onIntro: (Int) -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp)
            .toggleable(settings.showVideo, enabled = enabled, role = Role.Switch, onValueChange = onShow),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
            Text(stringResource(R.string.songs_video), style = RowTitle)
            Text(
                stringResource(if (settings.showVideo) R.string.songs_video_on else R.string.songs_video_off),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Switch(settings.showVideo, onCheckedChange = null, enabled = enabled)
    }
    if (!settings.showVideo) return
    Divider()
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp)
            .toggleable(settings.isSmall, enabled = enabled, role = Role.Switch, onValueChange = onSmall),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
            Text(stringResource(R.string.songs_small), style = RowTitle)
            Text(stringResource(R.string.songs_small_hint), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Switch(settings.isSmall, onCheckedChange = null, enabled = enabled)
    }
    // With the small video there is no big one before the battle.
    if (settings.isSmall) return
    Divider()
    val title = stringResource(R.string.songs_intro)
    Text(title, style = RowTitle)
    FlowRow(
        Modifier.fillMaxWidth().selectableGroup().semantics { contentDescription = title },
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        INTRO_CHOICES.forEach { seconds ->
            Choice(
                stringResource(R.string.songs_seconds, seconds),
                pluralStringResource(R.plurals.songs_seconds_spoken, seconds, seconds),
                isOn = seconds == settings.introSeconds,
                enabled = enabled,
                Modifier.weight(1f).widthIn(min = 64.dp),
            ) { onIntro(seconds) }
        }
    }
}

@Composable
private fun Choice(text: String, spoken: String, isOn: Boolean, enabled: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Box(
        modifier.heightIn(min = 48.dp)
            .clip(MaterialTheme.shapes.medium)
            .background(if (isOn) colors.tertiary else colors.surfaceContainerHighest)
            .selectable(isOn, enabled = enabled, role = Role.RadioButton, onClick = onClick)
            .semantics { contentDescription = spoken }
            .padding(8.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(text, color = if (isOn) colors.onTertiary else colors.onSurface, style = RowTitle)
    }
}

@Composable
private fun AddSong(state: SongsState, isFull: Boolean, onType: (String) -> Unit, onAdd: () -> Unit) {
    val label = stringResource(R.string.songs_add_label)
    // The field keeps its own text: a fast keyboard would lose letters on the way through the view model.
    var text by remember { mutableStateOf(state.link) }
    LaunchedEffect(state.link) { if (state.link.isEmpty()) text = "" }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(label, Modifier.padding(horizontal = 4.dp), style = RowTitle)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                value = text,
                onValueChange = { typed ->
                    text = typed.take(MAX_LINK)
                    onType(text)
                },
                modifier = Modifier.weight(1f).semantics { contentDescription = label },
                enabled = !isFull && !state.adding,
                placeholder = { Text(stringResource(R.string.songs_example), maxLines = 1) },
                isError = state.linkIsBad,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { onAdd() }),
                singleLine = true,
                shape = MaterialTheme.shapes.medium,
            )
            MainButton(stringResource(R.string.songs_add), onAdd, enabled = !isFull && state.saving == null, busy = state.adding)
        }
        val note = state.note ?: if (isFull) Note(R.string.songs_full) else null
        if (note != null) Message(note)
    }
}

private const val MAX_LINK = 300

@Composable
private fun SongList(songs: List<Song>, enabled: Boolean, onRemove: (Song) -> Unit, onRestore: () -> Unit) {
    Row(Modifier.padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(
            stringResource(R.string.songs_list),
            Modifier.weight(1f).semantics { heading() },
            style = MaterialTheme.typography.titleLarge.copy(fontSize = 18.sp),
        )
        Text(
            stringResource(R.string.songs_count, songs.size, BrushingSongs.MAX_SONGS),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
    Panel {
        if (songs.isEmpty()) Text(stringResource(R.string.songs_none), style = MaterialTheme.typography.bodyLarge)
        songs.forEachIndexed { index, song ->
            if (index > 0) Divider()
            SongRow(song, enabled) { onRemove(song) }
        }
    }
    val missing = BrushingSongs.starters.any { starter -> songs.none { it.id == starter.id } }
    if (missing && songs.size < BrushingSongs.MAX_SONGS) {
        SideButton(stringResource(R.string.songs_restore), onRestore, enabled = enabled)
    }
}

@Composable
private fun SongRow(song: Song, enabled: Boolean, onRemove: () -> Unit) {
    val (title, by) = song.titleAndMaker(stringResource(R.string.songs_youtube))
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(
            Modifier.size(80.dp, 45.dp).clip(MaterialTheme.shapes.small).background(MaterialTheme.colorScheme.surfaceContainerHighest),
            contentAlignment = Alignment.Center,
        ) {
            // Stays behind the picture, and shows alone without a connection.
            Icon(painterResource(R.drawable.settings_note), null, Modifier.size(24.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
            AsyncImage("https://i.ytimg.com/vi/${song.id}/mqdefault.jpg", null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        }
        Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}, Arrangement.spacedBy(2.dp)) {
            Text(title, style = RowTitle)
            Text(by, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        IconButton(onRemove, enabled = enabled) {
            Icon(painterResource(R.drawable.settings_trash), stringResource(R.string.songs_remove, song.title), Modifier.size(24.dp))
        }
    }
}

/** The starter songs are saved as "Title (Maker)". Other titles are YouTube's own and stay whole. */
internal fun Song.titleAndMaker(otherwise: String): Pair<String, String> {
    val parts = Regex("(.+) \\((.+)\\)").matchEntire(title)
    if (parts == null || BrushingSongs.starters.none { it.id == id }) return title to otherwise
    return parts.groupValues[1] to parts.groupValues[2]
}
