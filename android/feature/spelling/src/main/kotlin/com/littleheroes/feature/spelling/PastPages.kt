package com.littleheroes.feature.spelling

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.KidSpelling
import com.littleheroes.core.data.SpellingWeek
import com.littleheroes.core.design.EmptyState
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.SideButton
import java.time.Clock

@Composable
internal fun PastWeeksPage(spelling: KidSpelling, onBack: () -> Unit, picker: @Composable () -> Unit, modifier: Modifier, onOpen: (SpellingWeek) -> Unit) =
    SpellingScreen(stringResource(R.string.spelling_past_title), onBack, modifier) {
        picker()
        if (spelling.past.isEmpty()) {
            EmptyState(stringResource(R.string.spelling_past_none), stringResource(R.string.spelling_past_none_detail))
        } else {
            Hint(stringResource(R.string.spelling_past_detail))
            Rows {
                spelling.past.forEachIndexed { index, week ->
                    if (index > 0) Line()
                    val detail = someOf(week.words.map { it.text }) + "\n" + stringResource(R.string.spelling_past_known, week.known, week.words.size)
                    OpenRow(R.drawable.spelling_past, dayName(week.startedAt), detail) { onOpen(week) }
                }
            }
        }
    }

/** [week] is null once it is deleted or used again, here or on another phone. */
@Composable
internal fun OldWeekPage(
    kid: Kid,
    week: SpellingWeek?,
    state: SpellingState,
    model: SpellingViewModel,
    onBack: () -> Unit,
    onUsed: () -> Unit,
    modifier: Modifier,
) {
    if (week == null) {
        LaunchedEffect(Unit) { onBack() }
        return
    }
    var changing by rememberSaveable { mutableStateOf<String?>(null) }
    var deleting by rememberSaveable { mutableStateOf(false) }
    val word = week.words.find { it.id == changing }
    SpellingScreen(dayName(week.startedAt), onBack, modifier) {
        if (word == null && !deleting) Problems(state)
        Panel {
            Known(stringResource(R.string.spelling_past_words, kid.name), stringResource(R.string.spelling_past_known, week.known, week.words.size), week)
            BlueButton(
                stringResource(R.string.spelling_past_use), R.drawable.spelling_week, { model.change(onUsed) { useAgain(kid, week) } },
                Modifier.fillMaxWidth(), enabled = !state.busy,
            )
        }
        WordRows(week, state, model) { changing = it.id }
        SideButton(
            stringResource(R.string.spelling_past_delete), { deleting = true }, Modifier.fillMaxWidth(),
            enabled = !state.busy, color = MaterialTheme.colorScheme.error, icon = R.drawable.spelling_trash,
        )
    }
    if (word != null) ChangeWordSheet(kid, week, word, state, model) { changing = null }
    if (deleting) DeleteWeekSheet(kid, week, state, model, { deleting = false }, onBack)
}

@Composable
internal fun TestPage(
    kids: List<Kid>,
    kid: Kid,
    spelling: KidSpelling,
    state: SpellingState,
    model: SpellingViewModel,
    onBack: () -> Unit,
    clock: Clock,
    modifier: Modifier,
) = SpellingScreen(stringResource(R.string.spelling_test_title), onBack, modifier) {
    val test = spelling.tests.firstOrNull()
    if (test == null) {
        EmptyState(stringResource(R.string.spelling_test_none), stringResource(R.string.spelling_test_none_detail, kid.name))
        return@SpellingScreen
    }
    val now = clock.instant()
    val (right, missed) = test.answers.partition { it.isRight }
    if (state.noSound) Problems(state)
    Panel {
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
            Initial(kid, kids, 48.dp)
            Column(Modifier.weight(1f)) {
                Text(stringResource(R.string.spelling_test_score, test.right, test.answers.size), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                Text(
                    stringResource(R.string.spelling_test_when, kid.name, dayWords(test.at, now), clockTime(test.at)),
                    style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        Share(test.right, test.answers.size)
    }
    if (missed.isNotEmpty()) {
        Heading(stringResource(R.string.spelling_test_missed), missed.size)
        Rows {
            missed.forEachIndexed { index, answer ->
                if (index > 0) Line()
                Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                    HearWord(answer.word, state.hearing == answer.word) { model.hear(answer.word, answer.word) }
                    Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}) {
                        Text(answer.word, style = RowTitle)
                        val wrote = if (answer.wrote.isEmpty()) stringResource(R.string.spelling_test_wrote_nothing, kid.name) else stringResource(R.string.spelling_test_wrote, kid.name, answer.wrote)
                        Text(wrote, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
    if (right.isNotEmpty()) {
        Heading(stringResource(R.string.spelling_test_right), right.size)
        Panel { Text(right.joinToString(", ") { it.word }, style = MaterialTheme.typography.bodyLarge) }
    }
    val earlier = spelling.tests.drop(1)
    if (earlier.isNotEmpty()) {
        Heading(stringResource(R.string.spelling_test_earlier))
        Rows {
            earlier.forEachIndexed { index, old ->
                if (index > 0) Line()
                RowParts(R.drawable.spelling_list, dayWords(old.at, now).capital(), null, Modifier.semantics(mergeDescendants = true) {}) {
                    Text(stringResource(R.string.spelling_test_part, old.right, old.answers.size), style = MaterialTheme.typography.bodyLarge)
                }
            }
        }
    }
    Hint(stringResource(R.string.spelling_test_detail))
}
