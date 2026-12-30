package com.littleheroes.feature.studio

import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.StudioKind
import com.littleheroes.core.data.StudioThing
import com.littleheroes.core.data.StudioWay
import com.littleheroes.core.design.EmptyState
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.ScrollingPage
import com.littleheroes.core.design.SideButton
import com.littleheroes.core.pictures.WebPicture

/** Everything the parents made in the Reward studio, and taking it back. */
@Composable
internal fun ThingsPage(services: HeroServices, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val model = viewModel { ThingsViewModel(services) }
    val state by model.state.collectAsStateWithLifecycle()
    var leaving by remember { mutableStateOf<StudioThing?>(null) }
    ScrollingPage(modifier.fillMaxSize()) {
        PageHeader(stringResource(R.string.studio_things), onBack = onBack)
        Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 24.dp), Arrangement.spacedBy(14.dp)) {
            if (state.things == null) {
                NotReady(state.isOffline, model::retry)
                return@Column
            }
            Shelves(state.shelf, model::show)
            state.note?.let { note -> Notice(if (note.name == null) stringResource(note.text) else stringResource(note.text, note.name), isError = note.isError) }
            if (state.shown.isEmpty()) {
                EmptyState(stringResource(R.string.studio_none), stringResource(R.string.studio_none_detail))
            } else {
                Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer) {
                    Column(Modifier.padding(start = 16.dp, end = 4.dp)) {
                        state.shown.forEachIndexed { index, thing ->
                            if (index > 0) HorizontalDivider(color = MaterialTheme.colorScheme.surfaceContainerHighest)
                            ThingRow(thing, state.kids, isEnabled = !state.isBusy) { leaving = thing }
                            val missing = state.kids.filter { it.id in state.notReceived[thing.id].orEmpty() }
                            if (missing.isNotEmpty()) NotReceived(thing, missing, isEnabled = !state.isBusy) { model.giveAgain(thing) }
                        }
                    }
                }
                Quiet(stringResource(R.string.studio_kids_keep), Modifier.padding(horizontal = 4.dp))
            }
        }
    }
    leaving?.let { thing ->
        AlertDialog(
            onDismissRequest = { leaving = null },
            title = { Text(stringResource(R.string.studio_take_back_question, thing.name)) },
            text = {
                val detail = if (thing.kind == StudioKind.Villain) R.string.studio_take_back_villain else R.string.studio_take_back_detail
                Text(stringResource(detail), style = MaterialTheme.typography.bodyLarge)
            },
            confirmButton = { TextButton({ leaving = null; model.takeBack(thing) }) { Text(stringResource(R.string.studio_take_back_yes)) } },
            dismissButton = { TextButton({ leaving = null }) { Text(stringResource(R.string.studio_keep)) } },
        )
    }
}

@Composable
private fun NotReady(isOffline: Boolean, onRetry: () -> Unit) {
    if (isOffline) {
        Text(stringResource(R.string.studio_offline), style = MaterialTheme.typography.bodyLarge)
        SideButton(stringResource(R.string.studio_try_again), onRetry)
    } else {
        val words = stringResource(R.string.studio_loading)
        Box(Modifier.fillMaxWidth(), Alignment.Center) { CircularProgressIndicator(Modifier.padding(8.dp).size(32.dp).semantics { contentDescription = words }) }
    }
}

/** The headline font at the size of a row. */
internal val RowTitle: TextStyle
    @Composable get() = MaterialTheme.typography.titleLarge.copy(fontSize = 16.sp, lineHeight = 21.sp)

@Composable
internal fun Quiet(text: String, modifier: Modifier = Modifier) =
    Text(text, modifier, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)

@Composable
private fun Shelves(chosen: Shelf, onPick: (Shelf) -> Unit) {
    val name = stringResource(R.string.studio_show)
    val colors = MaterialTheme.colorScheme
    BoxWithConstraints(Modifier.fillMaxWidth().selectableGroup().semantics { contentDescription = name }) {
        // In large text the four names don't fit side by side.
        val columns = if (maxWidth / LocalDensity.current.fontScale < 280.dp) 2 else Shelf.entries.size
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Shelf.entries.chunked(columns).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.forEach { shelf ->
                        val isOn = shelf == chosen
                        Box(
                            Modifier.weight(1f).heightIn(min = 48.dp).clip(MaterialTheme.shapes.medium).background(if (isOn) colors.tertiary else colors.surfaceContainerHighest)
                                .selectable(isOn, role = Role.RadioButton) { onPick(shelf) }.padding(4.dp),
                            Alignment.Center,
                        ) { Text(stringResource(shelf.words), color = if (isOn) colors.onTertiary else colors.onSurface, style = RowTitle) }
                    }
                }
            }
        }
    }
}

@Composable
private fun ThingRow(thing: StudioThing, kids: List<Kid>, isEnabled: Boolean, onTakeBack: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(vertical = 10.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Box(Modifier.size(56.dp).clip(MaterialTheme.shapes.medium).background(MaterialTheme.colorScheme.surfaceContainerHighest), Alignment.Center) {
            WebPicture(thing.picture, null, Modifier.fillMaxSize())
        }
        Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}) {
            Text(thing.name, style = RowTitle)
            Quiet(stringResource(R.string.studio_line, stringResource(thing.kind.words), thing.about(kids)))
        }
        IconButton(onTakeBack, enabled = isEnabled) {
            Icon(painterResource(R.drawable.studio_trash), stringResource(R.string.studio_take_back, thing.name), Modifier.size(24.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/** A gift that hasn't reached every kid it is for. */
@Composable
private fun NotReceived(thing: StudioThing, kids: List<Kid>, isEnabled: Boolean, onGive: () -> Unit) {
    val names = kids.joinToString { it.name }
    val spoken = stringResource(R.string.studio_give_again_spoken, thing.name, names)
    BoxWithConstraints(Modifier.fillMaxWidth().padding(start = 68.dp, end = 12.dp, bottom = 10.dp)) {
        val text = @Composable { modifier: Modifier -> Text(stringResource(R.string.studio_not_received, names), modifier, style = MaterialTheme.typography.bodyMedium) }
        val button = @Composable {
            FilledTonalButton(onGive, Modifier.heightIn(min = 48.dp).semantics { contentDescription = spoken }, enabled = isEnabled) { Text(stringResource(R.string.studio_give_again)) }
        }
        // In large text the button leaves no room for the names beside it.
        if (maxWidth / LocalDensity.current.fontScale < 200.dp) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                text(Modifier)
                button()
            }
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                text(Modifier.weight(1f))
                button()
            }
        }
    }
}

@Composable
private fun StudioThing.about(kids: List<Kid>): String {
    val who = kids.find { it.id == heroId }?.name ?: stringResource(R.string.studio_all_kids)
    return when (way) {
        StudioWay.Gift -> stringResource(R.string.studio_gift, who)
        StudioWay.Shop -> pluralStringResource(R.plurals.studio_shop, coins.toInt(), coins.toInt(), who)
        StudioWay.Goal -> stringResource(R.string.studio_goal, who)
        null -> pluralStringResource(R.plurals.studio_pays, coins.toInt(), coins.toInt())
    }
}

internal val StudioKind.words
    @StringRes get() = when (this) {
        StudioKind.Weapon -> R.string.studio_weapon
        StudioKind.HeroGear -> R.string.studio_hero_gear
        StudioKind.PetGear -> R.string.studio_pet_gear
        StudioKind.Badge -> R.string.studio_badge
        StudioKind.Trophy -> R.string.studio_trophy
        StudioKind.Furniture -> R.string.studio_furniture
        StudioKind.Toy -> R.string.studio_toy
        StudioKind.Snack -> R.string.studio_snack
        StudioKind.Villain -> R.string.studio_villain
    }
