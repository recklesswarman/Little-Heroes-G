package com.littleheroes.feature.rex

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.littleheroes.core.contract.RexVoice
import com.littleheroes.core.data.RexSettings
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.SideButton

@Composable
internal fun VoicePage(saved: RexSettings, state: RexState, model: RexViewModel, onBack: () -> Unit, modifier: Modifier) =
    RexScreen(stringResource(R.string.rex_voice), onBack, modifier) {
        state.problem?.let { Notice(stringResource(it), isError = true) }
        if (state.noSound) Notice(stringResource(R.string.rex_no_sound), isError = true)
        Column(Modifier.selectableGroup(), Arrangement.spacedBy(10.dp)) {
            RexVoice.entries.forEach { voice ->
                val line = stringResource(R.string.voice_line, voice.key)
                VoiceCard(
                    voice, isOn = voice == saved.voice, isPlaying = state.hearing == voice.key,
                    onPick = { if (!state.busy && voice != saved.voice) model.change { setVoice(voice) } },
                    onHear = { model.hear(voice.key, line, voice.sound) },
                )
            }
        }
        Hint(stringResource(R.string.voice_detail))
    }

@Composable
private fun VoiceCard(voice: RexVoice, isOn: Boolean, isPlaying: Boolean, onPick: () -> Unit, onHear: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        shape = MaterialTheme.shapes.large,
        color = if (isOn) colors.surfaceContainerHighest else colors.surfaceContainer,
        contentColor = colors.onSurface,
        border = BorderStroke(2.dp, if (isOn) colors.secondary else Color.Transparent),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(
                Modifier.weight(1f).selectable(isOn, role = Role.RadioButton, onClick = onPick).heightIn(min = 72.dp).padding(start = 16.dp, top = 10.dp, bottom = 10.dp),
                Arrangement.Center,
            ) {
                Text(voice.key, style = RowTitle)
                Text(stringResource(voice.words), style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
            }
            HearButton(voice.key, isPlaying, Modifier.padding(horizontal = 8.dp), onHear)
        }
    }
}

@Composable
internal fun HearButton(what: String, isPlaying: Boolean, modifier: Modifier = Modifier, onHear: () -> Unit) = SideButton(
    stringResource(if (isPlaying) R.string.rex_stop else R.string.rex_hear),
    onHear,
    modifier,
    spoken = stringResource(if (isPlaying) R.string.rex_stop_this else R.string.rex_hear_this, what),
    color = MaterialTheme.colorScheme.tertiary,
    icon = if (isPlaying) R.drawable.rex_stop else R.drawable.rex_play,
)

internal val RexVoice.words
    get() = when (this) {
        RexVoice.Puck -> R.string.voice_puck
        RexVoice.Aoede -> R.string.voice_aoede
        RexVoice.Charon -> R.string.voice_charon
        RexVoice.Fenrir -> R.string.voice_fenrir
        RexVoice.Kore -> R.string.voice_kore
    }
