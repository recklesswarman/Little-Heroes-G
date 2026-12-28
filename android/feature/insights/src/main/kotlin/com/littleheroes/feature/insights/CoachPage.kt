package com.littleheroes.feature.insights

import android.content.Intent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.Coaching
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.PillarKind
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.SideButton

/** A week written up by the server's AI, when the parent asks for it. */
@Composable
fun CoachingPage(
    services: HeroServices,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    onAsk: (() -> Unit)? = null,
    onKidSettings: (() -> Unit)? = null,
) {
    val model = viewModel { CoachViewModel(services) }
    val state by model.state.collectAsStateWithLifecycle()
    val asked = state.asked
    val coaching = state.written[asked]
    InsightPage(stringResource(R.string.coach_title), onBack, modifier) {
        KidPicks(state.kids, asked.kidId) { model.pick(asked.copy(kidId = it)) }
        val weeks = listOf(R.string.coach_this_week, R.string.coach_last_week, R.string.coach_two_weeks).map { stringResource(it) }
        Picks(stringResource(R.string.coach_week), listOf(0, 1, 2), asked.weeksAgo, { weeks[it] }) { model.pick(asked.copy(weeksAgo = it)) }
        state.problem?.let { Notice(stringResource(it), isError = true) }
        if (state.writing == asked) {
            Row(Modifier.padding(8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                CircularProgressIndicator()
                Quiet(stringResource(R.string.coach_writing))
            }
        }
        if (coaching == null) {
            Quiet(stringResource(R.string.coach_about))
        } else {
            Written(coaching, state.kids.find { it.id == asked.kidId }, state.added, model)
        }
        Links(onKidSettings = onKidSettings, onAsk = onAsk, coaching = coaching)
        if (coaching == null) {
            MainButton(stringResource(R.string.coach_write), model::write, Modifier.fillMaxWidth(), busy = state.writing != null)
        } else {
            SideButton(stringResource(R.string.coach_again), model::write, Modifier.fillMaxWidth(), enabled = state.writing == null)
        }
    }
}

@Composable
private fun Written(coaching: Coaching, kid: Kid?, added: Set<String>, model: CoachViewModel) {
    Panel {
        Column {
            Text(stringResource(R.string.coach_summary), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge.copy(fontSize = 18.sp, lineHeight = 23.sp))
            Quiet(stringResource(R.string.coach_by_ai))
        }
        Text(coaching.summary, style = MaterialTheme.typography.bodyLarge)
        if (coaching.milestone.isNotEmpty()) Text(coaching.milestone, style = MaterialTheme.typography.bodyLarge)
    }
    if (coaching.pillars.isNotEmpty()) {
        Panel {
            coaching.pillars.forEachIndexed { index, pillar ->
                if (index > 0) HorizontalDivider(color = MaterialTheme.colorScheme.surfaceContainerHighest)
                Column(Modifier.semantics(mergeDescendants = true) {}) {
                    Heading(
                        stringResource(
                            when (pillar.kind) {
                                PillarKind.Routines -> R.string.coach_routines
                                PillarKind.Learning -> R.string.coach_learning
                                PillarKind.Hygiene -> R.string.coach_hygiene
                                PillarKind.Feelings -> R.string.coach_feelings
                            },
                        ),
                    )
                    Quiet(pillar.achievement)
                    Quiet(pillar.tip)
                }
            }
        }
    }
    Text(stringResource(R.string.coach_next), Modifier.padding(start = 4.dp).semantics { heading() }, style = MaterialTheme.typography.titleLarge.copy(fontSize = 18.sp, lineHeight = 23.sp))
    Panel {
        if (coaching.nextWeek.isNotEmpty()) Text(coaching.nextWeek, style = MaterialTheme.typography.bodyLarge)
        coaching.habits.forEach { habit ->
            val words = habit.replace('_', ' ').replaceFirstChar { it.uppercase() }
            Suggestion(
                words,
                stringResource(if (kid == null) R.string.coach_habit_pick_kid else R.string.coach_habit_detail),
                stringResource(R.string.coach_add_habit),
                isAdded = kid != null && "habit:${kid.id}:$habit" in added,
                onAdd = kid?.let { { model.addHabit(it, habit) } },
            )
        }
        if (coaching.reward.isNotEmpty()) {
            val description = stringResource(R.string.coach_reward_description)
            Suggestion(
                coaching.reward,
                stringResource(R.string.coach_reward_detail),
                stringResource(R.string.coach_add_reward),
                isAdded = "reward:${kid?.id}:${coaching.reward}" in added,
                onAdd = { model.addReward(coaching.reward, kid?.id, description) },
            )
        }
    }
}

@Composable
private fun Heading(text: String) = Text(text, style = MaterialTheme.typography.titleLarge.copy(fontSize = 16.sp, lineHeight = 21.sp))

@Composable
private fun Suggestion(title: String, detail: String, button: String, isAdded: Boolean, onAdd: (() -> Unit)?) {
    val words: @Composable (Modifier) -> Unit = { place ->
        Column(place) {
            Heading(title)
            Quiet(detail)
        }
    }
    val add = @Composable {
        if (onAdd != null) {
            SideButton(
                if (isAdded) stringResource(R.string.coach_added) else button, onAdd,
                enabled = !isAdded, spoken = "$button: $title", color = MaterialTheme.colorScheme.primary,
            )
        }
    }
    if (isCramped()) {
        words(Modifier)
        add()
    } else {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            words(Modifier.weight(1f))
            add()
        }
    }
}

@Composable
private fun Links(onKidSettings: (() -> Unit)?, onAsk: (() -> Unit)?, coaching: Coaching?) {
    val context = LocalContext.current
    val share = coaching?.let {
        val text = listOf(it.summary, it.milestone, it.nextWeek).filter(String::isNotEmpty).joinToString("\n\n")
        val open: () -> Unit = {
            context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null))
        }
        open
    }
    val links = listOfNotNull(
        onKidSettings?.let { Triple(stringResource(R.string.coach_change_link), stringResource(R.string.coach_change_link_detail), it) },
        onAsk?.let { Triple(stringResource(R.string.coach_ask_link), stringResource(R.string.coach_ask_link_detail), it) },
        share?.let { Triple(stringResource(R.string.coach_share), "", it) },
    )
    if (links.isEmpty()) return
    Panel {
        links.forEachIndexed { index, (title, detail, open) ->
            if (index > 0) HorizontalDivider(color = MaterialTheme.colorScheme.surfaceContainerHighest)
            Column(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button, onClick = open), Arrangement.Center) {
                Heading(title)
                if (detail.isNotEmpty()) Quiet(detail)
            }
        }
    }
}
