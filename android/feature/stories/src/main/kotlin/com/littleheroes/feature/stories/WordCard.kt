package com.littleheroes.feature.stories

import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.littleheroes.core.data.WordHelp
import com.littleheroes.core.data.WordHelpRepository
import com.littleheroes.core.design.KidIconButton
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.LocalReadAloud

private val words = Regex("[A-Za-z][A-Za-z'’]*")

/** The word at this letter, or null between words. */
internal fun wordAt(text: String, offset: Int): IntRange? = words.findAll(text).firstOrNull { offset in it.range }?.range

/** Story text where a kid can tap a word. TalkBack reads the text as a whole. */
@Composable
internal fun TapText(text: String, tapped: String?, onWord: (String) -> Unit, modifier: Modifier, style: TextStyle, color: Color = Color.Unspecified, textAlign: TextAlign? = null) {
    val currentOnWord by rememberUpdatedState(onWord)
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    val mark = MaterialTheme.colorScheme.tertiaryContainer.copy(alpha = 0.5f)
    val shown = buildAnnotatedString {
        append(text)
        if (tapped != null) words.findAll(text).filter { it.value == tapped }.forEach { addStyle(SpanStyle(background = mark), it.range.first, it.range.last + 1) }
    }
    Text(
        shown,
        modifier.pointerInput(text) {
            detectTapGestures { at ->
                val lines = layout ?: return@detectTapGestures
                // Beside or below the text, the nearest letter isn't what the kid meant.
                val line = lines.getLineForVerticalPosition(at.y)
                if (at.x < lines.getLineLeft(line) || at.x > lines.getLineRight(line)) return@detectTapGestures
                wordAt(text, lines.getOffsetForPosition(at))?.let { currentOnWord(text.substring(it)) }
            }
        },
        style = style, color = color, textAlign = textAlign, onTextLayout = { layout = it },
    )
}

/** "Juniper" and "Juniper's". */
internal fun isName(word: String, vararg names: String?): Boolean =
    names.filterNotNull().flatMap { words.findAll(it) }.any { word.substringBefore('’').substringBefore('\'').equals(it.value.substringBefore('’').substringBefore('\''), ignoreCase = true) }

private val paper = Color(0xFFE8F1FA)
private val ink = Color(0xFF12202C)
private val blue = Color(0xFF1C5A85)

/** What [word] means. [isName] keeps the names of the kid and the pet on the tablet. */
@Composable
internal fun WordCard(word: String, isName: Boolean, help: WordHelpRepository, onClose: () -> Unit) {
    val voice = LocalReadAloud.current
    val found by produceState<WordHelp?>(null, word) {
        value = null
        value = if (isName) WordHelp() else help.explain(word)
    }
    Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.large, color = paper, contentColor = ink) {
        Row(Modifier.padding(start = 18.dp, top = 12.dp, end = 10.dp, bottom = 12.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            Column(Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite }) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                    Text(word, style = KidType.number)
                    val parts = found?.parts.orEmpty()
                    if (parts.size > 1) Text(parts.joinToString("·"), style = KidType.card.copy(fontSize = 17.sp), color = blue)
                }
                val now = found
                Text(
                    when {
                        now == null -> stringResource(R.string.word_looking)
                        now.meaning != null -> now.meaning!!
                        else -> stringResource(R.string.word_unknown)
                    },
                    style = KidType.body.copy(fontSize = 16.sp, lineHeight = 21.sp),
                )
                now?.source?.let { Text(stringResource(R.string.word_source, it), style = KidType.body.copy(fontSize = 12.sp, lineHeight = 16.sp), color = blue) }
            }
            KidIconButton(KidIcons.Speaker, stringResource(R.string.word_hear, word), { voice.speak(word) }, Modifier.size(48.dp), color = Color.White, background = blue)
            KidIconButton(cross, stringResource(R.string.word_close), onClose, Modifier.size(48.dp), color = ink, background = Color.Transparent)
        }
    }
}
