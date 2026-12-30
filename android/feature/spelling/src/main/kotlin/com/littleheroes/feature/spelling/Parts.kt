package com.littleheroes.feature.spelling

import android.icu.text.ListFormatter
import android.text.format.DateFormat
import androidx.annotation.DrawableRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLocale
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.SpellingWeek
import com.littleheroes.core.data.SpellingWord
import com.littleheroes.core.data.WordState
import com.littleheroes.core.design.Notice
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** The headline font at the size of a row. */
internal val RowTitle: TextStyle
    @Composable get() = MaterialTheme.typography.titleLarge.copy(fontSize = 16.sp, lineHeight = 21.sp)

@Composable
internal fun Heading(text: String, count: Int? = null) = Row(
    Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, top = 6.dp), Arrangement.SpaceBetween, Alignment.CenterVertically,
) {
    Text(text, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge.copy(fontSize = 18.sp, lineHeight = 24.sp))
    if (count != null) Text(count.toString(), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
internal fun Hint(text: String, modifier: Modifier = Modifier) = Text(
    text,
    modifier.padding(horizontal = 4.dp),
    style = MaterialTheme.typography.bodyMedium,
    color = MaterialTheme.colorScheme.onSurfaceVariant,
)

/** A box of rows with lines between them. */
@Composable
internal fun Rows(content: @Composable ColumnScope.() -> Unit) {
    Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 2.dp), content = content)
    }
}

@Composable
internal fun Line() = HorizontalDivider(color = MaterialTheme.colorScheme.surfaceContainerHighest)

@Composable
internal fun OpenRow(@DrawableRes icon: Int, title: String, detail: String? = null, onClick: () -> Unit) =
    RowParts(icon, title, detail, Modifier.clickable(role = Role.Button, onClick = onClick)) {
        Icon(painterResource(R.drawable.spelling_next), null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }

@Composable
internal fun SwitchRow(@DrawableRes icon: Int, title: String, detail: String?, isOn: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) =
    RowParts(icon, title, detail, Modifier.toggleable(isOn, enabled = enabled, role = Role.Switch, onValueChange = onChange)) { Switch(isOn, onCheckedChange = null) }

@Composable
internal fun RowParts(@DrawableRes icon: Int, title: String, detail: String?, modifier: Modifier = Modifier, end: @Composable RowScope.() -> Unit) {
    Row(
        modifier.fillMaxWidth().heightIn(min = 56.dp).padding(vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(painterResource(icon), null, Modifier.size(24.dp), tint = MaterialTheme.colorScheme.tertiary)
        Column(Modifier.weight(1f)) {
            Text(title, style = RowTitle)
            if (detail != null) Text(detail, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        end()
    }
}

/** Two side by side, or below each other when large text needs the room. */
@Composable
internal fun SideBySide(first: @Composable (Modifier) -> Unit, second: @Composable (Modifier) -> Unit) {
    if (columnsFor(2) == 1) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            first(Modifier.fillMaxWidth())
            second(Modifier.fillMaxWidth())
        }
    } else {
        Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(8.dp)) {
            first(Modifier.weight(1f).fillMaxHeight())
            second(Modifier.weight(1f).fillMaxHeight())
        }
    }
}

/** As many as fit, by the size of the window and of the text. */
@Composable
private fun columnsFor(most: Int): Int {
    val room = LocalWindowInfo.current.containerDpSize.width / LocalDensity.current.fontScale
    return (room / 150.dp).toInt().coerceIn(1, most)
}

/** Blue, for the second of two good choices. */
@Composable
internal fun BlueButton(text: String, @DrawableRes icon: Int, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) = Button(
    onClick = onClick,
    modifier = modifier.heightIn(min = 56.dp),
    enabled = enabled,
    shape = MaterialTheme.shapes.medium,
    colors = ButtonDefaults.buttonColors(MaterialTheme.colorScheme.tertiary, MaterialTheme.colorScheme.onTertiary),
    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
) {
    Icon(painterResource(icon), null, Modifier.padding(end = 8.dp).size(22.dp))
    Text(text, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
}

/** Whose words these are. Nothing to choose with one kid. */
@Composable
internal fun KidPicker(kids: List<Kid>, picked: Kid, onPick: (Kid) -> Unit) {
    if (kids.size < 2) return
    val label = stringResource(R.string.spelling_kids)
    val columns = columnsFor(if (kids.size == 2) 2 else 3)
    Column(Modifier.selectableGroup().semantics { contentDescription = label }, Arrangement.spacedBy(8.dp)) {
        kids.chunked(columns).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                row.forEach { kid -> KidChoice(kid, kids, kid.id == picked.id, Modifier.weight(1f)) { onPick(kid) } }
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun KidChoice(kid: Kid, kids: List<Kid>, isOn: Boolean, modifier: Modifier, onPick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val shape = MaterialTheme.shapes.medium
    Surface(
        modifier.clip(shape).selectable(isOn, role = Role.RadioButton, onClick = onPick),
        shape = shape, color = colors.surfaceContainer, contentColor = colors.onSurface,
        border = BorderStroke(2.dp, if (isOn) colors.secondary else colors.surfaceContainerHighest),
    ) {
        Row(
            Modifier.heightIn(min = 52.dp).padding(horizontal = 12.dp, vertical = 8.dp),
            Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Alignment.CenterVertically,
        ) {
            Initial(kid, kids, 30.dp)
            Text(kid.name, style = RowTitle, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** The first letter of a kid's name. The name itself is always beside it. */
@Composable
internal fun Initial(kid: Kid, kids: List<Kid>, size: Dp) {
    val colors = MaterialTheme.colorScheme
    val (back, ink) = when (kids.indexOfFirst { it.id == kid.id } % 3) {
        1 -> colors.secondary to colors.onSecondary
        2 -> colors.primary to colors.onPrimary
        else -> colors.tertiary to colors.onTertiary
    }
    Surface(Modifier.size(size).clearAndSetSemantics { }, shape = CircleShape, color = back, contentColor = ink) {
        Box(contentAlignment = Alignment.Center) {
            val letter = kid.name.trim().take(1).uppercase()
            Text(letter, style = MaterialTheme.typography.titleSmall.copy(fontSize = with(LocalDensity.current) { (size / 2.2f).toSp() }))
        }
    }
}

/** At both ends of a line, or below each other when a word would break. */
@Composable
internal fun WhereItFits(modifier: Modifier = Modifier, content: @Composable () -> Unit) = FlowRow(
    modifier, Arrangement.SpaceBetween, Arrangement.spacedBy(4.dp), itemVerticalAlignment = Alignment.CenterVertically,
) { content() }

/** "7 of 12" as a bar. The words beside it say the same. */
@Composable
internal fun Share(part: Int, whole: Int) = LinearProgressIndicator(
    { if (whole == 0) 0f else part.toFloat() / whole },
    Modifier.fillMaxWidth().height(8.dp).clip(CircleShape).clearAndSetSemantics { },
    color = MaterialTheme.colorScheme.primary,
    trackColor = MaterialTheme.colorScheme.surfaceContainerHighest,
    gapSize = 0.dp,
    drawStopIndicator = {},
)

@Composable
internal fun WordRows(week: SpellingWeek, state: SpellingState, model: SpellingViewModel, onChange: (SpellingWord) -> Unit) = Rows {
    week.words.forEachIndexed { index, word ->
        if (index > 0) Line()
        WordRow(word, state, model) { onChange(word) }
    }
}

@Composable
private fun WordRow(word: SpellingWord, state: SpellingState, model: SpellingViewModel, onChange: () -> Unit) {
    Row(Modifier.heightIn(min = 52.dp).padding(vertical = 2.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
        HearWord(word.text, state.hearing == word.id) { model.hear(word) }
        WhereItFits(Modifier.weight(1f).semantics(mergeDescendants = true) {}) {
            Text(word.text, style = RowTitle)
            StateChip(word.state)
        }
        IconButton(onChange, Modifier.size(48.dp), enabled = !state.busy) {
            Icon(painterResource(R.drawable.spelling_pencil), stringResource(R.string.spelling_word_change, word.text), Modifier.size(22.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
internal fun HearWord(word: String, isPlaying: Boolean, onClick: () -> Unit) = IconButton(onClick, Modifier.size(48.dp)) {
    Icon(
        painterResource(if (isPlaying) R.drawable.spelling_close else R.drawable.spelling_speaker),
        stringResource(if (isPlaying) R.string.spelling_word_stop else R.string.spelling_word_hear, word), Modifier.size(22.dp), tint = MaterialTheme.colorScheme.tertiary,
    )
}

@Composable
private fun StateChip(state: WordState) {
    val colors = MaterialTheme.colorScheme
    val (words, ink) = when (state) {
        WordState.New -> R.string.spelling_word_new to colors.onSurfaceVariant
        WordState.NeedsPractice -> R.string.spelling_word_needs to colors.secondary
        WordState.GettingThere -> R.string.spelling_word_almost to colors.tertiary
        WordState.Knows -> R.string.spelling_word_known to colors.primary
    }
    Surface(shape = RoundedCornerShape(8.dp), color = ink.copy(alpha = 0.16f), contentColor = ink) {
        Text(stringResource(words), Modifier.padding(horizontal = 8.dp, vertical = 3.dp), style = MaterialTheme.typography.labelLarge)
    }
}

/** One of a few, each with a line that says more. */
@Composable
internal fun Choice(title: String, detail: String, isOn: Boolean, onPick: () -> Unit, modifier: Modifier) {
    val colors = MaterialTheme.colorScheme
    val shape = MaterialTheme.shapes.medium
    Surface(
        modifier.clip(shape).selectable(isOn, role = Role.RadioButton, onClick = onPick),
        shape = shape,
        color = if (isOn) colors.tertiary else colors.surfaceContainerHighest,
        contentColor = if (isOn) colors.onTertiary else colors.onSurface,
    ) {
        Column(Modifier.heightIn(min = 60.dp).padding(8.dp), Arrangement.Center, Alignment.CenterHorizontally) {
            Text(title, style = RowTitle.copy(fontSize = 15.sp), textAlign = TextAlign.Center)
            Text(detail, style = MaterialTheme.typography.bodySmall, textAlign = TextAlign.Center)
        }
    }
}

/** From the bottom of the screen. A change that failed says so here, where the parent looks. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun Sheet(state: SpellingState, model: SpellingViewModel, onClose: () -> Unit, content: @Composable ColumnScope.() -> Unit) = ModalBottomSheet(
    onDismissRequest = {
        model.hush()
        model.closeProblem()
        onClose()
    },
    sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
) { SheetBody(state, content) }

@Composable
internal fun SheetBody(state: SpellingState, content: @Composable ColumnScope.() -> Unit) =
    Column(Modifier.verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 24.dp), Arrangement.spacedBy(12.dp)) {
        Problems(state)
        content()
    }

@Composable
internal fun Problems(state: SpellingState) {
    state.problem?.let { Notice(stringResource(it), isError = true) }
    if (state.noSound) Notice(stringResource(R.string.spelling_word_no_sound), isError = true)
}

@Composable
internal fun SheetTitle(text: String) = Text(text, Modifier.padding(horizontal = 4.dp).semantics { heading() }, style = MaterialTheme.typography.titleLarge)

/** "because and school", or "jump, house, made and 7 more". */
@Composable
internal fun someOf(words: List<String>): String {
    val shown = 3
    if (words.size > shown + 1) {
        return pluralStringResource(R.plurals.spelling_some_more, words.size - shown, words.take(shown).joinToString(", "), words.size - shown)
    }
    return ListFormatter.getInstance(LocalLocale.current.platformLocale).format(words)
}

private fun Instant.day(): LocalDate = atZone(ZoneId.systemDefault()).toLocalDate()

/** "December 14". */
@Composable
internal fun dayName(at: Instant): String = formatted(at, "MMMMd")

/** "today", "yesterday", "Wednesday" in the last week, and otherwise the date. */
@Composable
internal fun dayWords(at: Instant, now: Instant): String = when (at.day()) {
    now.day() -> stringResource(R.string.spelling_day_today)
    now.day().minusDays(1) -> stringResource(R.string.spelling_day_yesterday)
    in now.day().minusDays(6)..now.day() -> formatted(at, "EEEE")
    else -> dayName(at)
}

/** For the start of a line. */
@Composable
internal fun String.capital(): String {
    val locale = LocalLocale.current.platformLocale
    return replaceFirstChar { if (it.isLowerCase()) it.titlecase(locale) else it.toString() }
}

/** "4:20 PM" or "16:20", as the phone is set. */
@Composable
internal fun clockTime(at: Instant): String = formatted(at, if (DateFormat.is24HourFormat(LocalContext.current)) "Hm" else "hm")

@Composable
private fun formatted(at: Instant, parts: String): String {
    val locale = LocalLocale.current.platformLocale
    return DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, parts), locale).format(at.atZone(ZoneId.systemDefault()))
}
