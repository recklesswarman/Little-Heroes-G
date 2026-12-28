package com.littleheroes.feature.spelling

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.contract.StoryVoice
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.KidSpelling
import com.littleheroes.core.data.SpellingWeek
import com.littleheroes.core.data.StoryReadingRepository
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.ScrollingPage
import com.littleheroes.core.design.SideButton
import com.littleheroes.core.voice.AndroidStorySpeaker
import com.littleheroes.core.voice.StorySpeaker
import java.time.Clock
import kotlin.time.Duration

private enum class Page { Week, Add, Test, Past, OldWeek, Settings }
private enum class Question { NewWeek, Copy }

/** Each kid's spelling words from school, how well they know them, and the games with them. Handles its own Back. */
@Composable
fun SpellingPage(services: HeroServices, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    SpellingPages(services, onBack, { AndroidStorySpeaker(context, NoRecordings) }, modifier)
}

/** The device reads the words itself, so they aren't sent anywhere. */
private object NoRecordings : StoryReadingRepository {
    override suspend fun recording(text: String, voice: StoryVoice, patience: Duration): ByteArray? = null
}

@Composable
internal fun SpellingPages(services: HeroServices, onBack: () -> Unit, speaker: () -> StorySpeaker, modifier: Modifier = Modifier, clock: Clock = Clock.systemDefaultZone()) {
    val model = viewModel { SpellingViewModel(services, speaker()) }
    val state by model.state.collectAsStateWithLifecycle()
    var page by rememberSaveable { mutableStateOf(Page.Week) }
    var kidId by rememberSaveable { mutableStateOf<String?>(null) }
    var weekId by rememberSaveable { mutableStateOf<String?>(null) }
    val open = { next: Page ->
        model.hush()
        model.closeProblem()
        page = next
    }
    val back = { open(if (page == Page.OldWeek) Page.Past else Page.Week) }
    BackHandler(enabled = page != Page.Week, onBack = back)
    // No sound after leaving the page or the app.
    LifecycleResumeEffect(model) { onPauseOrDispose { model.hush() } }

    val kids = state.kids
    val kid = kids?.find { it.id == kidId } ?: kids?.firstOrNull()
    if (kids == null || kid == null) {
        SpellingScreen(stringResource(R.string.spelling_title), onBack, modifier) { NotYet(state, model::retry) }
        return
    }
    val spelling = state.of(kid)
    val picker: @Composable () -> Unit = {
        KidPicker(kids, kid) {
            model.hush()
            model.closeProblem()
            kidId = it.id
        }
    }
    // A page of one kid or week never keeps the scrolling or a question of another.
    key(page, kid.id, weekId.takeIf { page == Page.OldWeek }) {
        when (page) {
            Page.Week -> WeekPage(kids, kid, spelling, state, model, open, onBack, clock, picker, modifier)
            Page.Add -> AddWordsPage(kids, kid, state, model, back, modifier)
            Page.Test -> TestPage(kids, kid, spelling, state, model, back, clock, modifier)
            Page.Past -> PastWeeksPage(spelling, back, picker, modifier) {
                weekId = it.id
                open(Page.OldWeek)
            }
            Page.OldWeek -> OldWeekPage(kid, spelling.past.find { it.id == weekId }, state, model, { open(Page.Past) }, { open(Page.Week) }, modifier)
            Page.Settings -> SettingsPage(kid, spelling.settings, state, model, back, picker, modifier)
        }
    }
}

@Composable
internal fun SpellingScreen(title: String, onBack: () -> Unit, modifier: Modifier, content: @Composable ColumnScope.() -> Unit) {
    ScrollingPage(modifier, rememberScrollState()) {
        PageHeader(title, onBack = onBack)
        Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 24.dp), Arrangement.spacedBy(12.dp), content = content)
    }
}

@Composable
private fun NotYet(state: SpellingState, onRetry: () -> Unit) {
    if (state.kids != null) {
        Hint(stringResource(R.string.spelling_no_kids))
    } else if (state.offline) {
        Panel {
            Text(stringResource(R.string.spelling_offline), style = MaterialTheme.typography.bodyLarge)
            SideButton(stringResource(R.string.spelling_retry), onRetry)
        }
    } else {
        val words = stringResource(R.string.spelling_loading)
        Box(Modifier.fillMaxWidth().padding(32.dp), Alignment.Center) {
            CircularProgressIndicator(Modifier.size(32.dp).semantics { contentDescription = words })
        }
    }
}

@Composable
private fun WeekPage(
    kids: List<Kid>,
    kid: Kid,
    spelling: KidSpelling,
    state: SpellingState,
    model: SpellingViewModel,
    open: (Page) -> Unit,
    onBack: () -> Unit,
    clock: Clock,
    picker: @Composable () -> Unit,
    modifier: Modifier,
) {
    var changing by rememberSaveable { mutableStateOf<String?>(null) }
    var asking by rememberSaveable { mutableStateOf<Question?>(null) }
    val week = spelling.week?.takeIf { it.words.isNotEmpty() }
    val word = week?.words?.find { it.id == changing }
    val add = { open(Page.Add) }
    SpellingScreen(stringResource(R.string.spelling_title), onBack, modifier) {
        picker()
        if (word == null && asking == null) Problems(state)
        if (week == null) {
            Panel {
                Text(stringResource(R.string.spelling_week_none), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                Text(stringResource(R.string.spelling_week_none_detail), style = MaterialTheme.typography.bodyLarge)
                MainButton(stringResource(R.string.spelling_week_add), add, Modifier.fillMaxWidth())
            }
        } else {
            Panel {
                Known(stringResource(R.string.spelling_week_title), stringResource(R.string.spelling_week_known, kid.name, week.known, week.words.size), week)
                SideBySide(
                    { MainButton(stringResource(R.string.spelling_week_add), add, it) },
                    { BlueButton(stringResource(R.string.spelling_week_new), R.drawable.spelling_week, { asking = Question.NewWeek }, it, enabled = !state.busy) },
                )
            }
            WordRows(week, state, model) { changing = it.id }
        }
        Rows {
            if (week != null || spelling.tests.isNotEmpty()) {
                val last = spelling.tests.firstOrNull()
                val detail = if (last == null) {
                    stringResource(R.string.spelling_week_test_none)
                } else {
                    stringResource(R.string.spelling_week_test_last, dayWords(last.at, clock.instant()).capital(), last.right, last.answers.size)
                }
                OpenRow(R.drawable.spelling_list, stringResource(R.string.spelling_week_test), detail) { open(Page.Test) }
                Line()
            }
            OpenRow(R.drawable.spelling_past, stringResource(R.string.spelling_week_past), pastSummary(spelling.past)) { open(Page.Past) }
            Line()
            val others = kids.filter { it.id != kid.id }
            if (week != null && others.isNotEmpty()) {
                val title = if (others.size == 1) stringResource(R.string.spelling_week_copy, others.single().name) else stringResource(R.string.spelling_week_copy_any)
                OpenRow(R.drawable.spelling_copy, title) { asking = Question.Copy }
                Line()
            }
            OpenRow(R.drawable.spelling_gear, stringResource(R.string.spelling_week_settings)) { open(Page.Settings) }
        }
    }
    if (week == null) return
    if (word != null) ChangeWordSheet(kid, week, word, state, model) { changing = null }
    when (asking) {
        Question.NewWeek -> NewWeekSheet(kid, week, state, model) { asking = null }
        Question.Copy -> CopySheet(kids.filter { it.id != kid.id }, kid, week, state, model) { asking = null }
        null -> Unit
    }
}

/** How many of a week's words the kid knows. */
@Composable
internal fun Known(title: String, words: String, week: SpellingWeek) {
    WhereItFits(Modifier.fillMaxWidth()) {
        Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
        Text(words, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.primary)
    }
    Share(week.known, week.words.size)
}

/** "3 weeks, 30 words". */
@Composable
private fun pastSummary(past: List<SpellingWeek>): String {
    if (past.isEmpty()) return stringResource(R.string.spelling_week_past_none)
    val words = past.sumOf { it.words.size }
    return stringResource(R.string.spelling_week_past_count, pluralStringResource(R.plurals.spelling_weeks, past.size, past.size), pluralStringResource(R.plurals.spelling_words, words, words))
}
