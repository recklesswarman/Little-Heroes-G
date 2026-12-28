package com.littleheroes.feature.spelling

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.unit.dp
import com.littleheroes.core.contract.SpellingRules
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.SpellingWeek
import com.littleheroes.core.data.SpellingWord
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.SideButton

@Composable
internal fun ChangeWordSheet(kid: Kid, week: SpellingWeek, word: SpellingWord, state: SpellingState, model: SpellingViewModel, onClose: () -> Unit) =
    Sheet(state, model, onClose) { ChangeWordForm(kid, week, word, state, model, onClose) }

@Composable
internal fun ChangeWordForm(kid: Kid, week: SpellingWeek, word: SpellingWord, state: SpellingState, model: SpellingViewModel, onClose: () -> Unit) {
    var text by rememberSaveable { mutableStateOf(word.text) }
    var hint by rememberSaveable { mutableStateOf(word.hint) }
    val newText = SpellingRules.cleanWord(text)
    val newHint = SpellingRules.cleanHint(hint)
    val isTwin = newText != null && week.words.any { it.id != word.id && SpellingRules.key(it.text) == SpellingRules.key(newText) }
    val done = {
        model.hush()
        onClose()
    }
    SheetTitle(stringResource(R.string.spelling_change_title))
    Field(
        stringResource(R.string.spelling_change_word), text, { text = it.take(2 * SpellingRules.MAX_WORD_LENGTH) },
        when {
            isTwin -> stringResource(R.string.spelling_change_twin)
            newText == null && text.isNotBlank() -> stringResource(R.string.spelling_change_bad_word)
            else -> null
        },
        // The keyboard must not "correct" a word into another one, or begin it with a capital.
        KeyboardOptions(KeyboardCapitalization.None, autoCorrectEnabled = false),
    )
    Field(
        stringResource(R.string.spelling_change_hint), hint, { hint = it.take(2 * SpellingRules.MAX_HINT_LENGTH) },
        if (newHint == null) stringResource(R.string.spelling_change_bad_hint) else null,
        KeyboardOptions(KeyboardCapitalization.Sentences),
    )
    Hint(stringResource(R.string.spelling_change_hint_detail))
    val isPlaying = state.hearing == word.id
    SideButton(
        stringResource(if (isPlaying) R.string.spelling_change_stop else R.string.spelling_change_hear),
        { model.hear(word.id, newText ?: word.text, newHint.orEmpty()) },
        Modifier.fillMaxWidth(), icon = if (isPlaying) R.drawable.spelling_close else R.drawable.spelling_speaker,
    )
    SideBySide(
        {
            SideButton(
                stringResource(R.string.spelling_change_remove), { model.change(done) { removeWord(kid, week, word) } }, it,
                enabled = !state.busy, color = MaterialTheme.colorScheme.error, icon = R.drawable.spelling_trash,
            )
        },
        {
            MainButton(
                stringResource(R.string.spelling_change_save),
                { if (newText != null && newHint != null) model.change(done) { changeWord(kid, week, word, newText, newHint) } },
                it,
                enabled = newText != null && newHint != null && !isTwin && (newText != word.text || newHint != word.hint),
                busy = state.busy,
            )
        },
    )
}

@Composable
private fun Field(label: String, value: String, onChange: (String) -> Unit, problem: String?, keyboard: KeyboardOptions) {
    Text(label, Modifier.padding(horizontal = 4.dp), style = MaterialTheme.typography.titleSmall)
    OutlinedTextField(
        value, onChange,
        Modifier.fillMaxWidth().semantics { contentDescription = label },
        supportingText = problem?.let { { Text(it) } },
        isError = problem != null,
        singleLine = true,
        textStyle = MaterialTheme.typography.bodyLarge,
        keyboardOptions = keyboard,
        shape = MaterialTheme.shapes.medium,
    )
}

@Composable
internal fun NewWeekSheet(kid: Kid, week: SpellingWeek, state: SpellingState, model: SpellingViewModel, onClose: () -> Unit) = Sheet(state, model, onClose) {
    var keep by rememberSaveable { mutableStateOf(false) }
    val tricky = week.tricky
    SheetTitle(stringResource(R.string.spelling_new_title, kid.name))
    Text(pluralStringResource(R.plurals.spelling_new_detail, week.words.size, week.words.size, kid.name), Modifier.padding(horizontal = 4.dp), style = MaterialTheme.typography.bodyLarge)
    if (tricky.isNotEmpty()) {
        Rows {
            val detail = pluralStringResource(R.plurals.spelling_new_keep_detail, tricky.size, tricky.size, someOf(tricky.map { it.text }))
            SwitchRow(R.drawable.spelling_star, stringResource(R.string.spelling_new_keep), detail, keep, !state.busy) { keep = it }
        }
    }
    SideBySide(
        { SideButton(stringResource(R.string.spelling_new_no), onClose, it, enabled = !state.busy) },
        { MainButton(stringResource(R.string.spelling_new_yes), { model.change(onClose) { startNewWeek(kid, week, keep && tricky.isNotEmpty()) } }, it, busy = state.busy) },
    )
}

@Composable
internal fun CopySheet(others: List<Kid>, kid: Kid, week: SpellingWeek, state: SpellingState, model: SpellingViewModel, onClose: () -> Unit) = Sheet(state, model, onClose) {
    var toId by rememberSaveable { mutableStateOf(others.first().id) }
    var replace by rememberSaveable { mutableStateOf(false) }
    val to = others.find { it.id == toId } ?: others.first()
    val theirs = state.of(to).words
    // Together they may be more than a week can have. Then only replacing works.
    val fits = (theirs + week.words).distinctBy { SpellingRules.key(it.text) }.size <= SpellingRules.MAX_WEEK_WORDS
    SheetTitle(pluralStringResource(R.plurals.spelling_copy_title, week.words.size, week.words.size, to.name))
    if (others.size > 1) KidPicker(others, to) { toId = it.id }
    val detail = if (theirs.isEmpty()) stringResource(R.string.spelling_copy_detail_none, to.name) else pluralStringResource(R.plurals.spelling_copy_detail, theirs.size, theirs.size, to.name)
    Text(detail, Modifier.padding(horizontal = 4.dp), style = MaterialTheme.typography.bodyLarge)
    if (theirs.isNotEmpty()) {
        val how = stringResource(R.string.spelling_copy_how)
        Column(Modifier.selectableGroup().semantics { contentDescription = how }, Arrangement.spacedBy(8.dp)) {
            SideBySide(
                { Choice(stringResource(R.string.spelling_copy_add, to.name), pluralStringResource(R.plurals.spelling_copy_add_detail, theirs.size, theirs.size), !replace, { replace = false }, it) },
                { Choice(stringResource(R.string.spelling_copy_replace, to.name), pluralStringResource(R.plurals.spelling_copy_replace_detail, theirs.size, theirs.size), replace, { replace = true }, it) },
            )
        }
        if (!fits && !replace) Hint(stringResource(R.string.spelling_add_full, to.name))
    }
    SideBySide(
        { SideButton(stringResource(R.string.spelling_copy_cancel), onClose, it, enabled = !state.busy) },
        { MainButton(stringResource(R.string.spelling_copy_yes), { model.change(onClose) { copyWords(kid, to, replace && theirs.isNotEmpty()) } }, it, enabled = fits || replace, busy = state.busy) },
    )
}

@Composable
internal fun DeleteWeekSheet(kid: Kid, week: SpellingWeek, state: SpellingState, model: SpellingViewModel, onClose: () -> Unit, onDeleted: () -> Unit) = Sheet(state, model, onClose) {
    SheetTitle(stringResource(R.string.spelling_past_delete_title, dayName(week.startedAt)))
    Text(stringResource(R.string.spelling_past_delete_detail, kid.name), Modifier.padding(horizontal = 4.dp), style = MaterialTheme.typography.bodyLarge)
    SideBySide(
        { SideButton(stringResource(R.string.spelling_past_keep), onClose, it, enabled = !state.busy) },
        {
            Button(
                { model.change(onDeleted) { deleteWeek(kid, week) } }, it, enabled = !state.busy, shape = MaterialTheme.shapes.medium,
                colors = ButtonDefaults.buttonColors(MaterialTheme.colorScheme.errorContainer, MaterialTheme.colorScheme.onErrorContainer),
            ) { Text(stringResource(R.string.spelling_past_delete_yes), style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center) }
        },
    )
}
