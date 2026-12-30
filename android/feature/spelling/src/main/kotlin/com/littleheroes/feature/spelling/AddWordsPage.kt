package com.littleheroes.feature.spelling

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.littleheroes.core.contract.SpellingRules
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.KidSpelling
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.SideButton

/** Longer than any list from school. */
private const val MAX_TEXT = 2_000

@Composable
internal fun AddWordsPage(kids: List<Kid>, kid: Kid, state: SpellingState, model: SpellingViewModel, onBack: () -> Unit, modifier: Modifier) {
    var text by rememberSaveable { mutableStateOf("") }
    var pickedIds by rememberSaveable { mutableStateOf(listOf(kid.id)) }
    val found = remember(text) { SpellingRules.find(text) }
    val picked = kids.filter { it.id in pickedIds }
    val full = picked.filter { !state.of(it).hasRoomFor(found.words) }

    Column(modifier.fillMaxSize().imePadding()) {
        SpellingScreen(stringResource(R.string.spelling_add_title), onBack, Modifier.weight(1f)) {
            Problems(state)
            val label = stringResource(R.string.spelling_add_label)
            Text(label, Modifier.padding(horizontal = 4.dp), style = MaterialTheme.typography.titleSmall)
            OutlinedTextField(
                text, { text = it.take(MAX_TEXT) },
                Modifier.fillMaxWidth().semantics { contentDescription = label },
                minLines = 4,
                textStyle = MaterialTheme.typography.bodyLarge,
                shape = MaterialTheme.shapes.medium,
            )
            Hint(stringResource(R.string.spelling_add_help))
            if (found.refused.isNotEmpty()) Notice(stringResource(R.string.spelling_add_refused, someOf(found.refused.map { it.take(30) })), isError = true)
            if (found.words.isNotEmpty()) {
                Heading(pluralStringResource(R.plurals.spelling_add_found, found.words.size, found.words.size))
                Flow { found.words.forEach { word -> FoundWord(word) { text = SpellingRules.without(text, word) } } }
            }
            if (kids.size > 1) {
                Heading(stringResource(R.string.spelling_add_for))
                Flow {
                    kids.forEach { one ->
                        KidChip(one, one.id in pickedIds) { on -> pickedIds = if (on) pickedIds + one.id else pickedIds - one.id }
                    }
                }
                Hint(stringResource(R.string.spelling_add_for_detail))
            }
            if (full.isNotEmpty()) Notice(stringResource(R.string.spelling_add_full, someOf(full.map { it.name })), isError = true)
        }
        Surface(Modifier.fillMaxWidth(), color = MaterialTheme.colorScheme.surfaceContainer) {
            Box(Modifier.padding(16.dp), Alignment.Center) {
                Column(Modifier.widthIn(max = 608.dp)) {
                    SideBySide(
                        { SideButton(stringResource(R.string.spelling_add_cancel), onBack, it) },
                        {
                            val count = found.words.size
                            MainButton(
                                if (count == 0) stringResource(R.string.spelling_add_none_yet) else pluralStringResource(R.plurals.spelling_add_words, count, count),
                                { model.change(done = onBack) { addWords(picked, found.words) } },
                                it, enabled = count > 0 && picked.isNotEmpty() && full.isEmpty(), busy = state.busy,
                            )
                        },
                    )
                }
            }
        }
    }
}

private fun KidSpelling.hasRoomFor(words: List<String>): Boolean =
    (this.words.map { it.text } + words).distinctBy(SpellingRules::key).size <= SpellingRules.MAX_WEEK_WORDS

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Flow(content: @Composable () -> Unit) =
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) { content() }

@Composable
private fun FoundWord(word: String, onTakeOut: () -> Unit) {
    val spoken = stringResource(R.string.spelling_add_take_out, word)
    Surface(onTakeOut, Modifier.semantics { contentDescription = spoken }, shape = CircleShape, color = MaterialTheme.colorScheme.surfaceContainerHighest) {
        Row(Modifier.heightIn(min = 48.dp).padding(horizontal = 16.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            Text(word, style = RowTitle)
            Icon(painterResource(R.drawable.spelling_close), null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
internal fun KidChip(kid: Kid, isOn: Boolean, onToggle: (Boolean) -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        Modifier.clip(CircleShape).toggleable(isOn, role = Role.Checkbox, onValueChange = onToggle),
        shape = CircleShape,
        color = if (isOn) colors.tertiary else colors.surfaceContainerHighest,
        contentColor = if (isOn) colors.onTertiary else colors.onSurface,
    ) {
        Box(Modifier.heightIn(min = 48.dp).padding(horizontal = 18.dp), Alignment.Center) { Text(kid.name, style = MaterialTheme.typography.titleSmall) }
    }
}
