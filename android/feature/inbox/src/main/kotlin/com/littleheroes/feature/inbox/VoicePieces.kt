package com.littleheroes.feature.inbox

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.HeroMessage
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.MAX_VOICE_SECONDS
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.RecordingRing
import com.littleheroes.core.design.SideButton
import com.littleheroes.core.design.VoiceBar
import com.littleheroes.core.design.voiceLength
import com.littleheroes.core.voice.VoiceNote
import com.littleheroes.core.voice.VoiceProblem
import com.littleheroes.core.voice.VoiceState

/** All new messages are always there, and the last few others. */
private const val SHOWN = 3

/** What the server saves as the text of a message that was only spoken (shared/ledger/messages.js). */
private const val ONLY_SPOKEN = "Voice message"

@Composable
internal fun FromKids(
    messages: List<HeroMessage>,
    kids: List<Kid>,
    voice: VoiceState,
    onHear: (HeroMessage) -> Unit,
    onDelete: (HeroMessage) -> Unit,
    onAnswer: (HeroMessage) -> Unit,
) {
    var isAll by rememberSaveable { mutableStateOf(false) }
    val title = if (messages.any { it.isNew }) R.string.messages_new else R.string.messages_from_kids
    Text(stringResource(title), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
    val shown = if (isAll) messages else messages.filterIndexed { place, message -> place < SHOWN || message.isNew }
    shown.forEach { message ->
        key(message.id) { FromKid(message, kids, voice, { onHear(message) }, { onDelete(message) }) { onAnswer(message) } }
    }
    if (isAll || shown.size < messages.size) {
        SideButton(stringResource(if (isAll) R.string.messages_show_fewer else R.string.messages_show_all), { isAll = !isAll }, Modifier.fillMaxWidth())
    }
}

@Composable
private fun FromKid(message: HeroMessage, kids: List<Kid>, voice: VoiceState, onHear: () -> Unit, onDelete: () -> Unit, onAnswer: () -> Unit) {
    val kid = kids.named(message.heroId)
    val name = kidName(kid)
    Panel {
        Row(Modifier.semantics(mergeDescendants = true) {}, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            KidBadge(kid, kids, Modifier.align(Alignment.Top))
            Column(Modifier.weight(1f)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        stringResource(R.string.inbox_who_when, name, timeAgo(message.sentAt, short = true)), Modifier.weight(1f),
                        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    if (message.isNew) NewMark()
                }
                Text(
                    when (val question = message.answerTo) {
                        null -> message.text
                        ONLY_SPOKEN -> stringResource(R.string.messages_answer_to_voice)
                        else -> stringResource(R.string.messages_answer_to, question)
                    },
                    style = MaterialTheme.typography.titleLarge,
                )
            }
        }
        message.voiceSeconds?.let { MessageVoice(message.id, it, stringResource(R.string.voice_play_from, name), voice, onHear) }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            SideButton(stringResource(R.string.messages_answer, name), onAnswer, Modifier.weight(1f), enabled = kid != null, icon = R.drawable.inbox_mic)
            DeleteButton(stringResource(R.string.message_delete_from, name), onDelete)
        }
    }
}

@Composable
private fun NewMark() = Surface(shape = CircleShape, color = MaterialTheme.colorScheme.secondary, contentColor = MaterialTheme.colorScheme.onSecondary) {
    Text(stringResource(R.string.messages_new_mark), Modifier.padding(horizontal = 10.dp, vertical = 2.dp), style = MaterialTheme.typography.labelLarge)
}

@Composable
internal fun MessageVoice(id: String, seconds: Int, playLabel: String, voice: VoiceState, onHear: () -> Unit) =
    VoiceBar(seconds, voice.playing == id, voice.loading == id, playLabel, stringResource(R.string.voice_stop_playing), onHear)

@Composable
internal fun DeleteButton(label: String, onClick: () -> Unit, modifier: Modifier = Modifier) =
    IconButton(onClick, modifier.size(48.dp).semantics { contentDescription = label }) { Picture(R.drawable.inbox_bin) }

@Composable
internal fun AskToDelete(onYes: () -> Unit, onNo: () -> Unit) = AlertDialog(
    onDismissRequest = onNo,
    title = { Text(stringResource(R.string.message_delete_title)) },
    text = { Text(stringResource(R.string.message_delete_detail), style = MaterialTheme.typography.bodyLarge) },
    confirmButton = { TextButton(onYes, Modifier.heightIn(min = 48.dp)) { Text(stringResource(R.string.message_delete)) } },
    dismissButton = { TextButton(onNo, Modifier.heightIn(min = 48.dp)) { Text(stringResource(R.string.message_delete_no)) } },
)

@Composable
internal fun RecordButton(onClick: () -> Unit, enabled: Boolean) = Column(horizontalAlignment = Alignment.CenterHorizontally) {
    val colors = MaterialTheme.colorScheme
    Button(
        onClick,
        Modifier.fillMaxWidth().heightIn(min = 56.dp),
        enabled = enabled,
        shape = MaterialTheme.shapes.medium,
        colors = ButtonDefaults.buttonColors(containerColor = colors.tertiaryContainer, contentColor = colors.onTertiary),
    ) {
        Picture(R.drawable.inbox_mic, Modifier.padding(end = 8.dp).size(24.dp))
        Text(stringResource(R.string.voice_record), style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
    }
    Text(pluralStringResource(R.plurals.voice_record_detail, MAX_VOICE_SECONDS, MAX_VOICE_SECONDS), Modifier.padding(top = 6.dp), style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
}

@Composable
internal fun Recording(seconds: Int, kid: Kid?, onCancel: () -> Unit, onStop: () -> Unit) = Panel {
    val left = MAX_VOICE_SECONDS - seconds
    val colors = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), Arrangement.spacedBy(18.dp), Alignment.CenterHorizontally) {
        Text(
            if (kid == null) stringResource(R.string.voice_recording_all) else stringResource(R.string.voice_recording_one, kid.name),
            style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center,
        )
        RecordingRing(seconds, MAX_VOICE_SECONDS, voiceLength(seconds), stringResource(R.string.voice_recording_spoken))
        Text(
            pluralStringResource(R.plurals.voice_seconds_left, left, left),
            style = MaterialTheme.typography.bodyLarge, color = colors.onSurfaceVariant,
        )
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
            SideButton(stringResource(R.string.voice_cancel), onCancel, Modifier.weight(1f).heightIn(min = 56.dp))
            Button(
                onStop,
                Modifier.weight(1.6f).heightIn(min = 56.dp),
                shape = MaterialTheme.shapes.medium,
                colors = ButtonDefaults.buttonColors(containerColor = colors.secondary, contentColor = colors.onSecondary),
            ) { Text(stringResource(R.string.voice_finish), style = MaterialTheme.typography.titleMedium) }
        }
    }
}

@Composable
internal fun ReadyToSend(note: VoiceNote, voice: VoiceState, onHear: () -> Unit, onAgain: () -> Unit, onDrop: () -> Unit, enabled: Boolean) = Panel {
    MessageVoice(note.id, note.seconds, stringResource(R.string.voice_play_yours), voice, onHear)
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        SideButton(stringResource(R.string.voice_again), onAgain, Modifier.weight(1f), enabled, icon = R.drawable.inbox_again)
        SideButton(stringResource(R.string.message_delete), onDrop, Modifier.weight(1f), enabled, icon = R.drawable.inbox_bin)
    }
}

@Composable
internal fun whoHears(kid: Kid?): String =
    if (kid == null) stringResource(R.string.voice_hears_all) else stringResource(R.string.voice_hears_one, kid.name)

@Composable
internal fun VoiceTrouble(problem: VoiceProblem?) {
    val words = when (problem ?: return) {
        VoiceProblem.NotAllowed -> R.string.voice_not_allowed
        VoiceProblem.NotRecorded -> R.string.voice_not_recorded
        VoiceProblem.NotLoaded -> R.string.voice_not_loaded
    }
    Notice(stringResource(words), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, isError = true)
}
