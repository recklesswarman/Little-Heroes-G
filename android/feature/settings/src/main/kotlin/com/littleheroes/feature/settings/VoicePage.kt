package com.littleheroes.feature.settings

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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.FilledIconToggleButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.foundation.BorderStroke
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil3.compose.AsyncImage

@Composable
internal fun VoicePage(stories: Stories, state: StoriesState, model: StoriesViewModel, samples: VoiceSamples, onBack: () -> Unit, modifier: Modifier) {
    val kid = state.kid ?: return
    val playing by samples.playing.collectAsStateWithLifecycle()
    val failed by samples.failed.collectAsStateWithLifecycle()
    val readers = readersFor(kid, stories.family)
    val picked = stories.family.voices[kid.id]
    // No sound after leaving the page or the app.
    LifecycleResumeEffect(samples) { onPauseOrDispose { samples.stop() } }

    SettingsPage(stringResource(R.string.stories_voice), onBack, modifier) {
        KidPicker(stories.kids, kid) {
            samples.stop()
            model.pick(it)
        }
        Hint(stringResource(R.string.kid_voice_detail, kid.name))
        state.note?.let { Message(it) }
        if (failed) Message(problem(R.string.voice_none))
        Column(Modifier.selectableGroup(), Arrangement.spacedBy(8.dp)) {
            PickSurface(picked == null, Modifier.fillMaxWidth(), { if (!state.busy && picked != null) model.setVoice(kid, null) }) {
                Row(
                    Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(painterResource(R.drawable.settings_speaker), null, Modifier.size(24.dp), tint = MaterialTheme.colorScheme.tertiary)
                    Column(Modifier.weight(1f)) {
                        Text(stringResource(R.string.voice_match), style = RowTitle)
                        Text(stringResource(R.string.voice_usual), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    if (picked == null) Icon(painterResource(R.drawable.settings_check), null, Modifier.size(24.dp), tint = MaterialTheme.colorScheme.secondary)
                }
            }
            BoxWithConstraints {
                val columns = if (maxWidth / LocalDensity.current.fontScale < 340.dp) 1 else 2
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    readers.chunked(columns).forEach { row ->
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            row.forEach { reader ->
                                val line = stringResource(R.string.kid_voice_line, reader.name)
                                ReaderCard(
                                    reader, isOn = reader.petId == picked, isPlaying = reader.petId == playing, Modifier.weight(1f),
                                    onPick = { if (!state.busy && reader.petId != picked) model.setVoice(kid, reader.petId) },
                                    onHear = { samples.toggle(reader.petId, line, reader.voice) },
                                )
                            }
                            if (row.size < columns) Box(Modifier.weight(1f))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ReaderCard(reader: Reader, isOn: Boolean, isPlaying: Boolean, modifier: Modifier, onPick: () -> Unit, onHear: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        modifier,
        shape = MaterialTheme.shapes.medium,
        color = if (isOn) colors.surfaceContainerHighest else colors.surfaceContainer,
        contentColor = colors.onSurface,
        border = BorderStroke(2.dp, if (isOn) colors.secondary else Color.Transparent),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Row(
                Modifier.weight(1f).selectable(isOn, role = Role.RadioButton, onClick = onPick).heightIn(min = 64.dp).padding(start = 8.dp, top = 6.dp, bottom = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(36.dp).clip(CircleShape).background(colors.surfaceContainerHigh)) {
                    AsyncImage(reader.pictureUrl, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                }
                Column(Modifier.weight(1f)) {
                    Text(reader.name, style = RowTitle)
                    Text(stringResource(reader.kindWords), style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
                }
            }
            FilledIconToggleButton(
                checked = isPlaying,
                onCheckedChange = { onHear() },
                modifier = Modifier.padding(4.dp).size(48.dp),
                colors = IconButtonDefaults.filledIconToggleButtonColors(
                    containerColor = colors.surfaceContainerHighest, contentColor = colors.onSurface,
                    checkedContainerColor = colors.secondary, checkedContentColor = colors.onSecondary,
                ),
            ) {
                Icon(
                    painterResource(if (isPlaying) R.drawable.settings_stop else R.drawable.settings_speaker),
                    stringResource(if (isPlaying) R.string.voice_stop else R.string.voice_hear, reader.name),
                    Modifier.size(20.dp),
                )
            }
        }
    }
}

private val Reader.kindWords
    get() = when {
        isHomemade -> R.string.voice_kind_own
        kind == "mystic" -> R.string.voice_kind_mystic
        kind == "aquatic" -> R.string.voice_kind_water
        kind == "mech" -> R.string.voice_kind_robot
        kind == "beast" -> R.string.voice_kind_beast
        else -> R.string.voice_kind_dino
    }
