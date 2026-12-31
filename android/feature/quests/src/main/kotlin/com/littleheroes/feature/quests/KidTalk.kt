package com.littleheroes.feature.quests

import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.KidMessage
import com.littleheroes.core.data.MAX_VOICE_SECONDS
import com.littleheroes.core.data.ParentTalkRepository
import com.littleheroes.core.data.Reason
import com.littleheroes.core.design.KidDialog
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.ReadAloudButton
import com.littleheroes.core.design.RecordingRing
import com.littleheroes.core.design.VoiceBar
import com.littleheroes.core.design.voiceLength
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.KidQuietButton
import com.littleheroes.core.pictures.KidTone
import com.littleheroes.core.voice.VoiceNotes
import com.littleheroes.core.voice.VoiceProblem
import com.littleheroes.core.voice.VoiceTools
import kotlinx.coroutines.launch
import java.util.UUID

/** Same as MAX_MESSAGE_LENGTH in shared/ledger/messages.js. */
private const val MAX_LENGTH = 200

/** What the box over the page is for. */
internal sealed interface TalkPage {
    /** Out loud. With [answerTo] it is the kid's one answer to that message. */
    data class Say(val answerTo: KidMessage?) : TalkPage
    data object Write : TalkPage
    data object Sent : TalkPage
}

internal enum class TalkProblem(@param:StringRes val words: Int) {
    Offline(R.string.talk_offline),
    TooMany(R.string.talk_too_many),
    DidNotWork(R.string.talk_failed),
}

/** Telling a parent something, and hearing what a parent said. */
internal class TalkModel(private val parents: ParentTalkRepository, tools: VoiceTools) : ViewModel() {
    val voice = VoiceNotes(tools, viewModelScope)

    var page by mutableStateOf<TalkPage?>(null)
        private set
    var text by mutableStateOf("")
        private set
    var isSending by mutableStateOf(false)
        private set
    var problem by mutableStateOf<TalkProblem?>(null)
        private set

    /** The parent's messages that got a voice answer. Shown at once: the server's copy follows. */
    var answered by mutableStateOf(emptySet<String>())
        private set

    /** Sending the same words again uses the same ID, so they never arrive twice. */
    private var written: Pair<String, String>? = null

    fun openVoice(answerTo: KidMessage?) {
        problem = null
        page = TalkPage.Say(answerTo)
        voice.record()
    }

    /** Android asked the kid or a parent, and the microphone stays off. */
    fun refused(answerTo: KidMessage?) {
        problem = null
        page = TalkPage.Say(answerTo)
        voice.refused()
    }

    fun openWriting() {
        problem = null
        page = TalkPage.Write
    }

    fun write(words: String) {
        text = words.take(MAX_LENGTH)
    }

    fun recordAgain() {
        problem = null
        voice.record()
    }

    /** The kid chose not to send it. */
    fun close() {
        if (isSending) return
        voice.drop()
        page = null
        problem = null
        text = ""
    }

    /** A tap next to the box, or going back, never throws away what a kid said or wrote. */
    fun closeIfEmpty() {
        val now = voice.state.value
        if (now.recording == null && now.note == null && text.isBlank()) close()
    }

    fun hear(message: KidMessage) = voice.toggle(message.id, { parents.recording(message) })

    fun send() {
        val open = page ?: return
        val words = text.trim()
        val note = voice.state.value.note
        if (isSending || (if (open is TalkPage.Say) note == null else words.isEmpty())) return
        voice.silence()
        isSending = true
        problem = null
        viewModelScope.launch {
            try {
                if (open is TalkPage.Say && note != null) {
                    parents.say(note.audio, note.id, open.answerTo)
                    open.answerTo?.let { answered = answered + it.id }
                } else {
                    parents.write(words, written?.takeIf { it.first == words }?.second ?: UUID.randomUUID().toString().also { written = words to it })
                    written = null
                }
                isSending = false
                close()
                page = TalkPage.Sent
            } catch (e: HeroException) {
                problem = when (e.reason) {
                    Reason.Offline -> TalkProblem.Offline
                    Reason.TooManyTries -> TalkProblem.TooMany
                    else -> TalkProblem.DidNotWork
                }
            } finally {
                isSending = false
            }
        }
    }

    override fun onCleared() = voice.drop()
}

/** Opens the box and turns the microphone on. The first time on a device, Android asks before that. */
@Composable
internal fun rememberTalk(talk: TalkModel): (KidMessage?) -> Unit {
    val aloud = LocalReadAloud.current
    val asked = remember(talk) { mutableStateOf<KidMessage?>(null) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
        if (allowed) talk.openVoice(asked.value) else talk.refused(asked.value)
    }
    return { answerTo ->
        // The app must not record its own voice.
        aloud.stop()
        asked.value = answerTo
        if (talk.voice.isAllowed) talk.openVoice(answerTo) else ask.launch(Manifest.permission.RECORD_AUDIO)
    }
}

/** The microphone and the sound go off with the page. What was recorded so far stays. */
@Composable
internal fun QuietWhenAway(talk: TalkModel) {
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { talk.voice.leave() }
    DisposableEffect(talk) { onDispose { talk.voice.leave() } }
}

@Composable
internal fun TalkCard(talk: TalkModel, onTalk: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(colors.surfaceContainer).padding(start = 16.dp, top = 14.dp, end = 16.dp, bottom = 12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(stringResource(R.string.talk_title), style = KidType.card)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            CardButton(
                stringResource(R.string.talk_say), KidIcons.Microphone, colors.secondary, colors.onSecondary, KidTone.Gold.edge,
                onTalk, Modifier.weight(1f), stringResource(R.string.talk_say_spoken),
            )
            CardButton(
                stringResource(R.string.talk_write), KidIcons.Write, colors.surfaceContainerHighest, colors.onSurface, null,
                talk::openWriting, Modifier.weight(1f), stringResource(R.string.talk_write_spoken),
            )
        }
    }
}

/** A lower button than the big ones on the quests, for the cards beside them. */
@Composable
internal fun CardButton(
    text: String,
    icon: ImageVector,
    color: Color,
    ink: Color,
    edge: Color?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    spoken: String = text,
) {
    val shape = RoundedCornerShape(16.dp)
    Box(modifier.padding(bottom = 4.dp)) {
        if (edge != null) Box(Modifier.matchParentSize().offset(y = 4.dp).background(edge, shape))
        Row(
            Modifier.fillMaxWidth().clip(shape).background(color).clickable(role = Role.Button, onClick = onClick)
                .semantics { contentDescription = spoken }.heightIn(min = 48.dp).padding(horizontal = 8.dp, vertical = 6.dp),
            Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
            Alignment.CenterVertically,
        ) {
            Icon(icon, null, Modifier.size(22.dp), tint = ink)
            Text(text, Modifier.weight(1f, fill = false), style = KidType.card.copy(fontSize = 18.sp), color = ink, textAlign = TextAlign.Center)
        }
    }
}

/** The box where a kid talks or writes, hears it back, and sends it. */
@Composable
internal fun TalkBox(talk: TalkModel, onTalk: (KidMessage?) -> Unit) {
    when (val page = talk.page ?: return) {
        is TalkPage.Say -> SayBox(talk, page, onTalk)
        TalkPage.Write -> KidDialog(stringResource(R.string.talk_write_title), talk::closeIfEmpty) {
            val label = stringResource(R.string.talk_write_title)
            OutlinedTextField(
                talk.text, talk::write, Modifier.fillMaxWidth().semantics { contentDescription = label },
                enabled = !talk.isSending,
                textStyle = KidType.body,
                placeholder = { Text(stringResource(R.string.talk_write_hint), style = KidType.body) },
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                minLines = 2,
                shape = RoundedCornerShape(16.dp),
            )
            Trouble(talk.problem?.words)
            KidButton(
                stringResource(R.string.talk_send), talk::send, busy = talk.isSending, enabled = talk.text.isNotBlank(), icon = KidIcons.Message,
            )
            KidQuietButton(stringResource(R.string.talk_do_not_send), talk::close, enabled = !talk.isSending)
        }
        TalkPage.Sent -> {
            val words = stringResource(R.string.talk_sent_detail)
            KidDialog(stringResource(R.string.talk_sent), talk::close, text = words) {
                KidButton(stringResource(R.string.talk_ok), talk::close, icon = KidIcons.Check)
            }
        }
    }
}

@Composable
private fun SayBox(talk: TalkModel, page: TalkPage.Say, onTalk: (KidMessage?) -> Unit) {
    val voice by talk.voice.state.collectAsStateWithLifecycle()
    val seconds = voice.recording
    val note = voice.note
    val title = when {
        seconds != null -> R.string.talk_listening
        note != null -> R.string.talk_yours
        voice.problem == VoiceProblem.NotAllowed -> R.string.talk_mic_off
        else -> R.string.talk_not_heard
    }
    KidDialog(stringResource(title), talk::closeIfEmpty) {
        when {
            seconds != null -> {
                RecordingRing(seconds, MAX_VOICE_SECONDS, voiceLength(seconds), stringResource(R.string.talk_listening), size = 170.dp)
                val left = MAX_VOICE_SECONDS - seconds
                Text(pluralStringResource(R.plurals.talk_seconds_left, left, left), style = KidType.body, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    KidQuietButton(stringResource(R.string.talk_close), talk::close, Modifier.weight(1f))
                    KidButton(stringResource(R.string.talk_stop), talk.voice::finish, Modifier.weight(1.3f), tone = KidTone.Gold, icon = KidIcons.Stop)
                }
            }
            note != null -> {
                VoiceBar(
                    note.seconds, voice.playing == note.id, voice.loading == note.id, stringResource(R.string.talk_hear_yours),
                    stringResource(R.string.talk_stop_playing), talk.voice::toggleNote,
                )
                Trouble(talk.problem?.words)
                KidButton(stringResource(R.string.talk_send), talk::send, busy = talk.isSending, icon = KidIcons.Message)
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    KidQuietButton(stringResource(R.string.talk_again), talk::recordAgain, Modifier.weight(1f), enabled = !talk.isSending)
                    KidQuietButton(stringResource(R.string.talk_do_not_send), talk::close, Modifier.weight(1f), enabled = !talk.isSending)
                }
            }
            else -> {
                Trouble(if (voice.problem == VoiceProblem.NotAllowed) R.string.talk_mic_off_detail else R.string.talk_not_heard_detail)
                KidButton(stringResource(R.string.talk_try_again), { onTalk(page.answerTo) }, tone = KidTone.Gold, icon = KidIcons.Microphone)
                KidQuietButton(stringResource(R.string.talk_write_instead), {
                    talk.close()
                    talk.openWriting()
                })
                KidQuietButton(stringResource(R.string.talk_close), talk::close)
            }
        }
    }
}

@Composable
private fun Trouble(@StringRes words: Int?) {
    val text = stringResource(words ?: return)
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(text, Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite }, style = KidType.body)
        ReadAloudButton(text)
    }
}
