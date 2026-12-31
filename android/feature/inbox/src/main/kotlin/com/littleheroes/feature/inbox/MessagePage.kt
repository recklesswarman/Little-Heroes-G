package com.littleheroes.feature.inbox

import android.Manifest
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.littleheroes.core.data.Bedtime
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.KidMessage
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.VOICE_REPLY
import com.littleheroes.core.voice.VoiceProblem
import com.littleheroes.core.voice.VoiceState
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.ScrollingPage
import com.littleheroes.core.design.SideButton
import java.time.ZoneId

/** The counter only shows when it starts to matter. */
private const val COUNT_FROM = 40

@Composable
internal fun MessagePage(viewModel: MessageViewModel, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val voice by viewModel.voice.state.collectAsStateWithLifecycle()
    val focus = LocalFocusManager.current
    // "Sent" is old news the next time the page opens.
    val leave = {
        viewModel.leave()
        onBack()
    }
    BackHandler(onBack = leave)
    // The microphone goes off with the screen.
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { viewModel.voice.leave() }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(viewModel, lifecycle) { lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { viewModel.readWhatIsOpen() } }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
        if (allowed) viewModel.voice.record() else viewModel.voice.refused()
    }
    val record = {
        focus.clearFocus()
        viewModel.dismissResult()
        if (viewModel.voice.isAllowed) viewModel.voice.record() else ask.launch(Manifest.permission.RECORD_AUDIO)
    }
    var deleting by rememberSaveable { mutableStateOf<List<String>?>(null) }
    deleting?.let { ids ->
        AskToDelete(onYes = {
            deleting = null
            viewModel.delete(ids)
        }) { deleting = null }
    }
    val isMakingVoice = voice.recording != null || voice.note != null

    val send = @Composable { width: Modifier ->
        Column(width, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            state.result?.let { Result(it) }
            val kid = state.heroId?.let(state.kids::named)
            MainButton(
                text = if (kid == null) stringResource(R.string.message_send_all) else stringResource(R.string.message_send_one, kid.name),
                onClick = {
                    focus.clearFocus()
                    viewModel.send()
                },
                modifier = Modifier.fillMaxWidth(),
                busy = state.sending,
            )
        }
    }

    BoxWithConstraints(modifier.fillMaxSize().imePadding()) {
        val short = isShort(maxHeight)
        Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
            ScrollingPage(Modifier.weight(1f)) {
                PageHeader(stringResource(R.string.messages_title), onBack = leave)
                Column(Modifier.padding(horizontal = 16.dp).padding(top = 8.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    if (!isMakingVoice && state.fromKids.isNotEmpty()) {
                        FromKids(state.fromKids, state.kids, voice, viewModel::hear, onDelete = { deleting = listOf(it.id) }) { message ->
                            viewModel.sendTo(message.heroId)
                            record()
                        }
                        VoiceTrouble(voice.problem.takeIf { it == VoiceProblem.NotLoaded })
                        state.deleteProblem?.let { Notice(stringResource(R.string.message_not_deleted, whyText(it)), isError = true) }
                    }
                    Section(stringResource(R.string.message_who))
                    KidPicker(state.kids, state.heroId, viewModel::sendTo)
                    val kid = state.heroId?.let(state.kids::named)
                    val seconds = voice.recording
                    val note = voice.note
                    when {
                        seconds != null -> Recording(seconds, kid, viewModel.voice::drop, viewModel.voice::finish)
                        note != null -> {
                            Section(stringResource(R.string.voice_yours))
                            ReadyToSend(note, voice, viewModel.voice::toggleNote, record, viewModel.voice::drop, enabled = !state.sending)
                            Tip(R.drawable.inbox_mic) { Text(whoHears(kid), style = MaterialTheme.typography.bodyLarge) }
                        }
                        else -> {
                            Section(stringResource(R.string.message_text))
                            MessageField(viewModel.text, viewModel::write, enabled = !state.sending)
                            ReadyLines(viewModel::write)
                            RecordButton(record, enabled = !state.sending)
                        }
                    }
                    VoiceTrouble(voice.problem.takeIf { it != VoiceProblem.NotLoaded || isMakingVoice || state.fromKids.isEmpty() })
                    if (short && seconds == null) send(Modifier.fillMaxWidth())
                    if (isMakingVoice) return@Column
                    Tip(R.drawable.inbox_speaker) { Text(hint(state.bedtime), style = MaterialTheme.typography.bodyLarge) }
                    if (state.recent.isNotEmpty()) Section(stringResource(R.string.message_recent))
                    state.recent.forEach { sent -> SentCard(sent, state.kids, voice, { viewModel.hear(sent) }) { deleting = sent.copies.map { it.id } } }
                }
            }
            if (!short && voice.recording == null) send(Modifier.widthIn(max = PageWidth).padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 16.dp))
        }
    }
}

@Composable
private fun Section(title: String) = Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)

@Composable
private fun hint(bedtime: Bedtime?): String =
    if (bedtime == null) {
        stringResource(R.string.message_hint)
    } else {
        stringResource(R.string.message_hint_bedtime, clockTime(bedtime.start), clockTime(bedtime.end))
    }

/** Three in a row on a phone, fewer when the text is large. */
@Composable
private fun KidPicker(kids: List<Kid>, picked: String?, onPick: (String?) -> Unit) {
    val choices = listOf<Kid?>(null) + kids
    BoxWithConstraints {
        val columns = (maxWidth / (110.dp * LocalDensity.current.fontScale)).toInt().coerceIn(1, 3)
        Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            choices.chunked(columns).forEach { row ->
                Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    row.forEach { kid ->
                        KidChoice(kid, kids, kid?.id == picked, { onPick(kid?.id) }, Modifier.weight(1f).fillMaxHeight())
                    }
                    repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

@Composable
private fun KidChoice(kid: Kid?, kids: List<Kid>, picked: Boolean, onPick: () -> Unit, modifier: Modifier) {
    val colors = MaterialTheme.colorScheme
    val shape = MaterialTheme.shapes.large
    Surface(
        modifier.heightIn(min = 88.dp).clip(shape).selectable(picked, role = Role.RadioButton, onClick = onPick),
        shape = shape,
        color = if (picked) colors.surfaceContainerHighest else colors.surfaceContainer,
        contentColor = colors.onSurface,
        border = BorderStroke(2.dp, if (picked) colors.secondary else Color.Transparent),
    ) {
        Column(
            Modifier.padding(8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterVertically),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            if (kid == null) {
                Badge(colors.primary, size = 36.dp) {
                    Surface(color = colors.primary) { Picture(R.drawable.inbox_kids, Modifier.size(22.dp)) }
                }
            } else {
                KidBadge(kid, kids, size = 36.dp)
            }
            Text(
                kid?.name ?: stringResource(R.string.message_all_kids),
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                textAlign = TextAlign.Center,
                style = MaterialTheme.typography.titleMedium,
            )
        }
    }
}

@Composable
private fun MessageField(text: String, onWrite: (String) -> Unit, enabled: Boolean) {
    val label = stringResource(R.string.message_text)
    val left = MAX_MESSAGE_LENGTH - text.length
    OutlinedTextField(
        value = text,
        onValueChange = onWrite,
        modifier = Modifier.fillMaxWidth().semantics { contentDescription = label },
        enabled = enabled,
        textStyle = MaterialTheme.typography.bodyLarge,
        placeholder = { Text(stringResource(R.string.message_placeholder)) },
        supportingText = if (left <= COUNT_FROM) {
            { Text(pluralStringResource(R.plurals.message_left, left, left)) }
        } else {
            null
        },
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        minLines = 3,
        shape = MaterialTheme.shapes.medium,
        colors = OutlinedTextFieldDefaults.colors(
            focusedContainerColor = MaterialTheme.colorScheme.surfaceContainerLowest,
            unfocusedContainerColor = MaterialTheme.colorScheme.surfaceContainerLowest,
        ),
    )
}

@Composable
private fun ReadyLines(onPick: (String) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        stringArrayResource(R.array.message_lines).forEach { line -> SideButton(line, { onPick(line) }) }
    }
}

@Composable
private fun Result(result: SendResult) = when (result) {
    is SendResult.Sent -> {
        val sent = result.kid?.let { stringResource(R.string.message_sent_one, it.name) } ?: stringResource(R.string.message_sent_all)
        val alertAt = result.alertAt
        Notice(
            if (alertAt == null) sent else stringResource(R.string.message_held, sent, clockTime(alertAt.atZone(ZoneId.systemDefault()).toLocalTime())),
        )
    }
    is SendResult.Failed -> {
        val why = if (result.reason == Reason.NoLongerThere) {
            stringResource(R.string.message_kid_gone)
        } else {
            whyText(result.reason, result.serverMessage)
        }
        Notice(stringResource(R.string.message_not_sent, why), isError = true)
    }
    SendResult.NoText -> Notice(stringResource(R.string.message_write_first))
    SendResult.NoKidPicked -> Notice(stringResource(R.string.message_pick_kid))
    SendResult.KidsNotLoaded -> Notice(stringResource(R.string.message_no_kids))
}

@Composable
private fun SentCard(message: SentMessage, kids: List<Kid>, voice: VoiceState, onHear: () -> Unit, onDelete: () -> Unit) {
    val (answered, waiting) = message.copies.partition { it.reply != null }
    val time = timeAgo(message.sentAt, short = true)
    Panel {
        Column(Modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            answered.forEach { Answer(it, kidName(kids.named(it.heroId))) }
            if (answered.isEmpty()) {
                Text(
                    if (message.forEveryone) {
                        stringResource(R.string.message_sent_all)
                    } else {
                        stringResource(R.string.message_sent_one, kidName(kids.named(message.copies.first().heroId)))
                    },
                    style = MaterialTheme.typography.titleMedium,
                )
            }
            Column {
                Quiet(stringResource(if (answered.isEmpty()) R.string.message_quote_unanswered else R.string.message_quote, message.text, time))
                if (answered.isEmpty()) {
                    Quiet(stringResource(R.string.message_no_answer))
                } else if (waiting.isNotEmpty()) {
                    val names = waiting.map { kidName(kids.named(it.heroId)) }.joinToString()
                    Quiet(stringResource(R.string.message_no_answer_from, names))
                }
            }
        }
        message.voiceSeconds?.let { MessageVoice(message.id, it, stringResource(R.string.voice_play_yours), voice, onHear) }
        DeleteButton(stringResource(R.string.message_delete_yours, message.text), onDelete, Modifier.align(Alignment.End))
    }
}

@Composable
private fun Quiet(text: String) =
    Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)

/** The emoji a kid can pick from, by their names in shared/ledger/messages.js. */
@Composable
private fun Answer(copy: KidMessage, name: String) {
    val (emoji, words) = when (copy.reply) {
        "heart" -> "❤️" to R.string.message_reply_heart
        "thumbs_up" -> "👍" to R.string.message_reply_thumbs_up
        "smile" -> "😊" to R.string.message_reply_smile
        "laugh" -> "😂" to R.string.message_reply_laugh
        "party" -> "🎉" to R.string.message_reply_party
        "hug" -> "🤗" to R.string.message_reply_hug
        VOICE_REPLY -> "🎤" to R.string.message_reply_voice
        else -> "💬" to R.string.message_reply_other
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Badge(MaterialTheme.colorScheme.surfaceContainerHighest, size = 40.dp) {
            Text(emoji, fontSize = with(LocalDensity.current) { 20.dp.toSp() })
        }
        Text(stringResource(words, name), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
    }
}
