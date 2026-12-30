package com.littleheroes.feature.rex

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.littleheroes.core.contract.PhraseKind
import com.littleheroes.core.contract.RexPhrase
import com.littleheroes.core.contract.RexRules
import com.littleheroes.core.data.RexSettings
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.SideButton

/** The kinds a parent can pick. Curiosity is only for phrases that have it already. */
private val kinds = PhraseKind.entries - PhraseKind.Curiosity

@Composable
internal fun PhrasesPage(saved: RexSettings, state: RexState, model: RexViewModel, onBack: () -> Unit, modifier: Modifier) {
    var shown by rememberSaveable { mutableStateOf<PhraseKind?>(null) }
    var restoring by rememberSaveable { mutableStateOf(false) }
    val add: @Composable () -> Unit = {
        SideButton(
            stringResource(R.string.phrases_add), { model.write(null) }, enabled = !state.busy,
            color = MaterialTheme.colorScheme.primary, icon = R.drawable.rex_plus,
        )
    }
    RexScreen(stringResource(R.string.rex_says), onBack, modifier, add) {
        Hint(stringResource(R.string.phrases_detail))
        if (state.draft == null) state.problem?.let { Notice(stringResource(it), isError = true) }
        if (state.draft == null && state.noSound) Notice(stringResource(R.string.rex_no_sound), isError = true)
        val names = kindNames()
        val all = stringResource(R.string.phrases_all)
        Choices(stringResource(R.string.phrases_kinds), listOf(null) + kinds, shown, { if (it == null) all else names.getValue(it) }) { shown = it }

        val phrases = saved.phrases.filter { shown == null || it.kind == shown }
        if (phrases.isEmpty()) {
            Hint(stringResource(R.string.phrases_none))
        } else {
            Rows {
                phrases.forEachIndexed { index, phrase ->
                    if (index > 0) Line()
                    PhraseRow(phrase, names.getValue(phrase.kind), state, saved, model)
                }
            }
        }
        SideButton(stringResource(R.string.phrases_restore), { restoring = true }, Modifier.fillMaxWidth(), enabled = !state.busy && saved.phrases != RexRules.startPhrases)
    }
    if (restoring) {
        Question(
            stringResource(R.string.phrases_restore_question), stringResource(R.string.phrases_restore_detail),
            stringResource(R.string.phrases_keep), stringResource(R.string.phrases_restore_yes), { restoring = false },
        ) { model.change { restorePhrases() } }
    }
    state.draft?.let { DraftSheet(it, state, saved, model) }
}

@Composable
private fun PhraseRow(phrase: RexPhrase, kind: String, state: RexState, saved: RexSettings, model: RexViewModel) {
    val colors = MaterialTheme.colorScheme
    val spoken = RexRules.spoken(phrase.text, state.kidName ?: stringResource(R.string.phrase_kid))
    val isPlaying = state.hearing == phrase.id
    Row(Modifier.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}) {
            Text(kind, style = MaterialTheme.typography.bodyMedium, color = colors.tertiary)
            Text(phrase.text, style = MaterialTheme.typography.bodyLarge)
        }
        IconButton({ model.hear(phrase.id, spoken, saved.voice.sound) }, Modifier.size(48.dp)) {
            Icon(
                painterResource(if (isPlaying) R.drawable.rex_stop else R.drawable.rex_play),
                stringResource(if (isPlaying) R.string.rex_stop_this else R.string.rex_hear_this, phrase.text), Modifier.size(22.dp), tint = colors.tertiary,
            )
        }
        IconButton({ model.write(phrase) }, Modifier.size(48.dp), enabled = !state.busy) {
            Icon(painterResource(R.drawable.rex_pencil), stringResource(R.string.phrases_change, phrase.text), Modifier.size(22.dp), tint = colors.onSurfaceVariant)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DraftSheet(draft: Draft, state: RexState, saved: RexSettings, model: RexViewModel) = ModalBottomSheet(
    onDismissRequest = model::closeDraft,
    sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
) { DraftForm(draft, state, saved, model) }

@Composable
internal fun DraftForm(draft: Draft, state: RexState, saved: RexSettings, model: RexViewModel) {
    var deleting by rememberSaveable { mutableStateOf(false) }
    val spoken = RexRules.spoken(draft.text, state.kidName ?: stringResource(R.string.phrase_kid))
    Column(Modifier.verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 24.dp), Arrangement.spacedBy(12.dp)) {
        Heading(stringResource(if (draft.old == null) R.string.phrase_new else R.string.phrase_change))
        state.problem?.let { Notice(stringResource(it), isError = true) }
        if (state.noSound) Notice(stringResource(R.string.rex_no_sound), isError = true)
        val label = stringResource(R.string.phrase_words)
        Text(label, Modifier.padding(horizontal = 4.dp), style = MaterialTheme.typography.titleSmall)
        OutlinedTextField(
            draft.text,
            { text -> model.edit { copy(text = text.take(RexRules.MAX_PHRASE_LENGTH)) } },
            Modifier.fillMaxWidth().semantics { contentDescription = label },
            supportingText = { Text(stringResource(R.string.phrase_letters, draft.text.length, RexRules.MAX_PHRASE_LENGTH)) },
            minLines = 2,
            textStyle = MaterialTheme.typography.bodyLarge,
        )
        val names = kindNames()
        val offered = if (draft.old?.kind == PhraseKind.Curiosity) PhraseKind.entries else kinds
        Choices(stringResource(R.string.phrase_kind), offered, draft.kind, names::getValue) { model.edit { copy(kind = it) } }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            HearButton(label, state.hearing == draft.id, Modifier.weight(1f)) { if (draft.text.isNotBlank()) model.hear(draft.id, spoken, saved.voice.sound) }
            if (draft.old != null && saved.phrases.size > 1) {
                SideButton(stringResource(R.string.phrase_delete), { deleting = true }, Modifier.weight(1f), enabled = !state.busy, color = MaterialTheme.colorScheme.error)
            }
        }
        MainButton(stringResource(R.string.phrase_save), model::saveDraft, Modifier.fillMaxWidth(), enabled = draft.phrase != null, busy = state.busy)
    }
    if (deleting) {
        Question(
            stringResource(R.string.phrase_delete_question), draft.old?.text.orEmpty(), stringResource(R.string.phrase_keep), stringResource(R.string.phrase_delete),
            { deleting = false }, MaterialTheme.colorScheme.error, model::deleteDraft,
        )
    }
}

@Composable
private fun Question(title: String, detail: String, no: String, yes: String, onClose: () -> Unit, color: Color = MaterialTheme.colorScheme.primary, onYes: () -> Unit) = AlertDialog(
    onDismissRequest = onClose,
    title = { Text(title) },
    text = { Text(detail, style = MaterialTheme.typography.bodyLarge) },
    confirmButton = {
        TextButton({
            onClose()
            onYes()
        }) { Text(yes, color = color) }
    },
    dismissButton = { TextButton(onClose) { Text(no) } },
)

@Composable
private fun kindNames(): Map<PhraseKind, String> = PhraseKind.entries.associateWith {
    stringResource(
        when (it) {
            PhraseKind.Encourage -> R.string.kind_encourage
            PhraseKind.Playful -> R.string.kind_playful
            PhraseKind.Hygiene -> R.string.kind_hygiene
            PhraseKind.Habits -> R.string.kind_habits
            PhraseKind.Kindness -> R.string.kind_kindness
            PhraseKind.Calm -> R.string.kind_calm
            PhraseKind.Curiosity -> R.string.kind_curiosity
            PhraseKind.Mine -> R.string.kind_mine
        },
    )
}
