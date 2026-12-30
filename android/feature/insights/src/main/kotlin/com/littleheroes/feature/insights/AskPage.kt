package com.littleheroes.feature.insights

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.ScrollingPage
import com.littleheroes.core.design.SideButton
import com.littleheroes.core.design.readAloud

/** Questions about the family's own records, answered by the server's AI. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AskPage(services: HeroServices, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val model = viewModel { AskViewModel(services) }
    val turns by model.turns.collectAsStateWithLifecycle()
    var typed by rememberSaveable { mutableStateOf("") }
    val waiting = turns.lastOrNull()?.let { it.answer == null && it.problem == null } == true
    val scroll = rememberScrollState()
    LaunchedEffect(turns) { scroll.animateScrollTo(scroll.maxValue) }
    Column(modifier.fillMaxSize().imePadding()) {
        ScrollingPage(Modifier.weight(1f), scroll) {
            PageHeader(stringResource(R.string.ask_title), onBack = onBack)
            Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 24.dp), Arrangement.spacedBy(14.dp)) {
                Quiet(stringResource(R.string.ask_about))
                turns.forEach { turn ->
                    Bubble(turn.question, mine = true)
                    val answer = turn.answer ?: turn.problem?.let { stringResource(it) } ?: stringResource(R.string.ask_thinking)
                    Bubble(answer, mine = false, isNewest = turn === turns.last())
                }
                Quiet(stringResource(R.string.ask_more))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf(R.string.ask_waiting_q, R.string.ask_streaks_q, R.string.ask_screen_q, R.string.ask_compare_q, R.string.ask_slips_q).forEach {
                        val question = stringResource(it)
                        SideButton(question, { model.ask(question) }, enabled = !waiting)
                    }
                }
            }
        }
        Box(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainerLow), Alignment.Center) {
            Row(Modifier.widthIn(max = 640.dp).fillMaxWidth().padding(16.dp, 12.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                val label = stringResource(R.string.ask_your)
                OutlinedTextField(
                    typed, { typed = it.take(500) },
                    Modifier.weight(1f).semantics { contentDescription = label },
                    placeholder = { Text(stringResource(R.string.ask_hint)) },
                    maxLines = 3,
                )
                MainButton(
                    stringResource(R.string.ask_send),
                    { if (model.ask(typed)) typed = "" },
                    enabled = typed.isNotBlank(),
                    busy = waiting,
                )
            }
        }
    }
}

@Composable
private fun Bubble(text: String, mine: Boolean, isNewest: Boolean = false) {
    val colors = MaterialTheme.colorScheme
    val said = stringResource(if (mine) R.string.ask_you else R.string.ask_ai, text)
    Box(Modifier.fillMaxWidth(), if (mine) Alignment.CenterEnd else Alignment.CenterStart) {
        Text(
            text,
            Modifier.widthIn(max = 320.dp)
                .clip(RoundedCornerShape(20.dp, 20.dp, if (mine) 6.dp else 20.dp, if (mine) 20.dp else 6.dp))
                .background(if (mine) colors.tertiary else colors.surfaceContainer)
                .padding(horizontal = 16.dp, vertical = 12.dp)
                // TalkBack reads the newest answer when it comes.
                .then(if (isNewest) Modifier.readAloud(said) else Modifier.semantics { contentDescription = said }),
            color = if (mine) colors.onTertiary else colors.onSurface,
            style = MaterialTheme.typography.bodyLarge,
        )
    }
}
