package com.littleheroes.feature.rex

import android.text.format.DateFormat
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLocale
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.contract.RexHabit
import com.littleheroes.core.contract.RexRules
import com.littleheroes.core.contract.RexTone
import com.littleheroes.core.contract.StoryVoice
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.RexSettings
import com.littleheroes.core.data.StoryReadingRepository
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.ScrollingPage
import com.littleheroes.core.design.SideButton
import com.littleheroes.core.voice.AndroidStorySpeaker
import com.littleheroes.core.voice.StorySpeaker
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import kotlin.time.Duration

private enum class Page { Hub, Voice, Phrases }

/** Rex's voice, his words and his rules. Handles its own Back. The row for blocked topics shows only when the caller can open them. */
@Composable
fun RexPage(services: HeroServices, onBack: () -> Unit, modifier: Modifier = Modifier, onBlockedTopics: (() -> Unit)? = null) {
    val context = LocalContext.current
    RexPages(services, onBack, onBlockedTopics, { AndroidStorySpeaker(context, NoRecordings) }, modifier)
}

/** Trying a voice uses the device's own, as on the web. */
private object NoRecordings : StoryReadingRepository {
    override suspend fun recording(text: String, voice: StoryVoice, patience: Duration): ByteArray? = null
}

@Composable
internal fun RexPages(services: HeroServices, onBack: () -> Unit, onBlockedTopics: (() -> Unit)?, speaker: () -> StorySpeaker, modifier: Modifier = Modifier) {
    val model = viewModel { RexViewModel(services, speaker()) }
    val state by model.state.collectAsStateWithLifecycle()
    var page by rememberSaveable { mutableStateOf(Page.Hub) }
    val open = { next: Page ->
        model.hush()
        model.closeProblem()
        page = next
    }
    BackHandler(enabled = page != Page.Hub) { open(Page.Hub) }
    // No sound after leaving the page or the app.
    LifecycleResumeEffect(model) { onPauseOrDispose { model.hush() } }

    val saved = state.saved
    when {
        saved == null -> RexScreen(stringResource(R.string.rex_title), onBack, modifier) { NotYet(state.offline, model::retry) }
        page == Page.Voice -> VoicePage(saved, state, model, { open(Page.Hub) }, modifier)
        page == Page.Phrases -> PhrasesPage(saved, state, model, { open(Page.Hub) }, modifier)
        else -> Hub(saved, state, model, open, onBack, onBlockedTopics, modifier)
    }
}

@Composable
internal fun RexScreen(
    title: String,
    onBack: () -> Unit,
    modifier: Modifier,
    actions: @Composable () -> Unit = {},
    content: @Composable ColumnScope.() -> Unit,
) {
    ScrollingPage(modifier.imePadding(), rememberScrollState()) {
        PageHeader(title, onBack = onBack, actions = { actions() })
        Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 24.dp), Arrangement.spacedBy(12.dp), content = content)
    }
}

@Composable
private fun NotYet(offline: Boolean, onRetry: () -> Unit) {
    if (offline) {
        Panel {
            Text(stringResource(R.string.rex_offline), style = MaterialTheme.typography.bodyLarge)
            SideButton(stringResource(R.string.rex_retry), onRetry)
        }
    } else {
        val words = stringResource(R.string.rex_loading)
        Box(Modifier.fillMaxWidth().padding(32.dp), Alignment.Center) {
            CircularProgressIndicator(Modifier.size(32.dp).semantics { contentDescription = words })
        }
    }
}

@Composable
private fun Hub(
    saved: RexSettings,
    state: RexState,
    model: RexViewModel,
    open: (Page) -> Unit,
    onBack: () -> Unit,
    onBlockedTopics: (() -> Unit)?,
    modifier: Modifier,
) = RexScreen(stringResource(R.string.rex_title), onBack, modifier) {
    val enabled = !state.busy
    state.problem?.let { Notice(stringResource(it), isError = true) }
    Rows {
        SwitchRow(R.drawable.rex_chat, stringResource(R.string.rex_chat), stringResource(R.string.rex_chat_detail), saved.canChat, enabled) { on ->
            model.change { setChat(on) }
        }
        Line()
        val voice = stringResource(R.string.rex_voice_now, saved.voice.key, stringResource(saved.voice.words))
        OpenRow(R.drawable.rex_play, stringResource(R.string.rex_voice), voice) { open(Page.Voice) }
        Line()
        val phrases = pluralStringResource(R.plurals.rex_phrases, saved.phrases.size, saved.phrases.size)
        OpenRow(R.drawable.rex_pencil, stringResource(R.string.rex_says), phrases) { open(Page.Phrases) }
    }

    val hours = hourNames(RexRules.bedtimes)
    Heading(stringResource(R.string.rex_bedtime))
    Hint(stringResource(R.string.rex_bedtime_detail))
    Choices(stringResource(R.string.rex_bedtime), RexRules.bedtimes, saved.bedtimeHour, { hours.getValue(it) }, enabled = enabled) { model.change { setBedtime(it) } }

    Heading(stringResource(R.string.rex_tone))
    val tones = RexTone.entries.associateWith { stringResource(it.words) }
    val lines = RexTone.entries.associateWith { stringResource(it.line) }
    Choices(stringResource(R.string.rex_tone), RexTone.entries, saved.tone, tones::getValue, 3, lines::getValue, enabled) { model.change { setTone(it) } }

    Heading(stringResource(R.string.rex_chats))
    Hint(stringResource(R.string.rex_chats_detail))
    // A limit saved elsewhere that isn't one of the usual ones still shows as picked.
    val limits = (RexRules.chatLimits + saved.chatsADay).distinct().sorted()
    val noLimit = stringResource(R.string.rex_no_limit)
    Choices(stringResource(R.string.rex_chats), limits, saved.chatsADay, { if (it == RexRules.NO_LIMIT) noLimit else it.toString() }, enabled = enabled) {
        model.change { setChatsADay(it) }
    }

    Heading(stringResource(R.string.rex_habits))
    Hint(stringResource(R.string.rex_habits_detail))
    val habits = RexHabit.entries.associateWith { stringResource(it.words) }
    Chips(stringResource(R.string.rex_habits), RexHabit.entries, saved.habits, habits::getValue, enabled, model::toggle)

    if (onBlockedTopics != null) {
        Rows { OpenRow(R.drawable.rex_block, stringResource(R.string.rex_topics), stringResource(R.string.rex_topics_detail), onBlockedTopics) }
    }
}

/** "8 PM", or "20:00" where people write it like that. */
@Composable
private fun hourNames(hours: List<Int>): Map<Int, String> {
    val pattern = if (DateFormat.is24HourFormat(LocalContext.current)) "H:mm" else "h a"
    val format = DateTimeFormatter.ofPattern(pattern, LocalLocale.current.platformLocale)
    return hours.associateWith { LocalTime.of(it, 0).format(format) }
}

private val RexTone.words
    get() = when (this) {
        RexTone.Energetic -> R.string.tone_energetic
        RexTone.Gentle -> R.string.tone_gentle
        RexTone.Focused -> R.string.tone_focused
    }

private val RexTone.line
    get() = when (this) {
        RexTone.Energetic -> R.string.tone_energetic_line
        RexTone.Gentle -> R.string.tone_gentle_line
        RexTone.Focused -> R.string.tone_focused_line
    }

private val RexHabit.words
    get() = when (this) {
        RexHabit.Brushing -> R.string.habit_brushing
        RexHabit.Reading -> R.string.habit_reading
        RexHabit.Bedtime -> R.string.habit_bedtime
        RexHabit.Toys -> R.string.habit_toys
        RexHabit.Veggies -> R.string.habit_veggies
        RexHabit.Water -> R.string.habit_water
    }
