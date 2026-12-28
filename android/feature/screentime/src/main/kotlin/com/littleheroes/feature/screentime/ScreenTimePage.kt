package com.littleheroes.feature.screentime

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.Bedtime
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.KidScreenTime
import com.littleheroes.core.data.ScreenRules
import com.littleheroes.core.data.screenDayLimits
import com.littleheroes.core.data.screenMinuteRates
import com.littleheroes.core.design.EmptyState
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.ScrollingPage
import com.littleheroes.core.design.SideButton
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

/**
 * Each kid's play time and its rules. A row for a setting that lives on another page shows
 * only when the caller says how to open it.
 */
@Composable
fun ScreenTimePage(
    services: HeroServices,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    onBedtime: (() -> Unit)? = null,
    onTabletInternet: (() -> Unit)? = null,
    onRexBedtime: (() -> Unit)? = null,
) {
    val model = viewModel { ScreenTimeViewModel(services) }
    val state by model.state.collectAsStateWithLifecycle()
    val kid = state.kid
    val rules = state.rules
    Column(modifier.fillMaxSize().imePadding()) {
        ScrollingPage(Modifier.weight(1f)) {
            PageHeader(stringResource(R.string.screen_title), onBack = onBack)
            Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 24.dp), Arrangement.spacedBy(14.dp)) {
                if (kid == null || rules == null) {
                    NoKidYet(state, model::retry)
                } else {
                    if (state.kids.orEmpty().size > 1) KidPicker(state.kids.orEmpty().map { it.kid }, kid.kid.id, model::pick)
                    TimeCard(kid, state.busy, model::add, model::setPaused)
                    state.note?.let { Notice(stringResource(it.text), isError = it.isError) }
                    Rules(kid.kid.name, rules, model::edit)
                    Elsewhere(state.bedtime, onBedtime, onTabletInternet, onRexBedtime)
                    LockMessage(rules.message) { text -> model.edit { copy(message = text) } }
                }
            }
        }
        if (kid != null) {
            Box(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainerLow), Alignment.Center) {
                MainButton(
                    stringResource(R.string.screen_save),
                    model::save,
                    Modifier.widthIn(max = 640.dp).fillMaxWidth().padding(16.dp, 12.dp),
                    enabled = state.canSave,
                )
            }
        }
    }
}

/** A narrow window with large text, where buttons side by side would break words. */
@Composable
internal fun isCramped(): Boolean =
    LocalWindowInfo.current.containerDpSize.width / LocalDensity.current.fontScale < 280.dp

@Composable
private fun NoKidYet(state: ScreenTimeState, onRetry: () -> Unit) {
    when {
        state.kids != null -> EmptyState(stringResource(R.string.screen_no_kids), stringResource(R.string.screen_no_kids_detail))
        state.offline -> Panel {
            Text(stringResource(R.string.screen_offline), style = MaterialTheme.typography.bodyLarge)
            SideButton(stringResource(R.string.screen_retry), onRetry)
        }
        else -> Box(Modifier.fillMaxWidth().padding(32.dp), Alignment.Center) { CircularProgressIndicator() }
    }
}

@Composable
internal fun KidPicker(kids: List<Kid>, picked: String?, onPick: (String) -> Unit) {
    val group = stringResource(R.string.screen_kids)
    val colors = MaterialTheme.colorScheme
    val columns = if (isCramped()) 1 else 2
    Column(Modifier.selectableGroup().semantics { contentDescription = group }, Arrangement.spacedBy(8.dp)) {
        kids.withIndex().chunked(columns).forEach { row ->
            Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(8.dp)) {
                row.forEach { (index, kid) ->
                    val isOn = kid.id == picked
                    Row(
                        Modifier.weight(1f).fillMaxHeight().heightIn(min = 52.dp)
                            .clip(MaterialTheme.shapes.medium)
                            .background(colors.surfaceContainer)
                            .border(BorderStroke(2.dp, if (isOn) colors.secondary else colors.surfaceContainerHighest), MaterialTheme.shapes.medium)
                            .selectable(isOn, role = Role.RadioButton) { onPick(kid.id) }
                            .padding(8.dp),
                        Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
                        Alignment.CenterVertically,
                    ) {
                        KidLetter(kid.name, index)
                        Text(kid.name, style = MaterialTheme.typography.titleSmall)
                    }
                }
                if (row.size < columns) Spacer(Modifier.weight(1f))
            }
        }
    }
}

@Composable
internal fun KidLetter(name: String, index: Int) {
    val colors = MaterialTheme.colorScheme
    val back = listOf(colors.tertiary, colors.secondary, colors.primary)[index % 3]
    val letter = name.trim().let { if (it.isEmpty()) "" else String(Character.toChars(it.codePointAt(0))).uppercase() }
    // A picture as much as a word, so it doesn't grow with the text size and stays inside its circle.
    val size = with(LocalDensity.current) { 14.dp.toSp() }
    Box(Modifier.size(30.dp).clip(CircleShape).background(back), Alignment.Center) {
        Text(letter, Modifier.clearAndSetSemantics {}, color = colors.surface, style = MaterialTheme.typography.titleSmall.copy(fontSize = size, lineHeight = size))
    }
}

@Composable
private fun TimeCard(shown: KidScreenTime, busy: Boolean, onAdd: (Int) -> Unit, onPause: (Boolean) -> Unit) = Panel {
    val name = shown.kid.name
    val colors = MaterialTheme.colorScheme
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(
            if (shown.paused) stringResource(R.string.screen_paused, name)
            else pluralStringResource(R.plurals.screen_can_play, shown.canPlay, name, shown.canPlay),
            Modifier.semantics { heading() },
            style = MaterialTheme.typography.titleLarge.copy(fontSize = 18.sp, lineHeight = 23.sp),
        )
        val used = pluralStringResource(R.plurals.screen_used, shown.rules.dayLimit, shown.usedToday, shown.rules.dayLimit)
        Text(
            if (shown.paused) pluralStringResource(R.plurals.screen_paused_kept, shown.savedMinutes, shown.savedMinutes)
            else stringResource(R.string.screen_used_saved, used, stringResource(R.string.screen_saved, shown.savedMinutes)),
            style = MaterialTheme.typography.bodyMedium,
            color = colors.onSurfaceVariant,
        )
    }
    if (!shown.paused) {
        UsedBar(shown)
        if (shown.usedToday >= shown.rules.dayLimit && shown.rules.dayLimit > 0) {
            Text(stringResource(R.string.screen_limit_reached), style = MaterialTheme.typography.bodyMedium, color = colors.tertiary)
        }
    }
    val more: @Composable (Modifier) -> Unit = { place ->
        SideButton(
            stringResource(R.string.screen_more), { onAdd(STEP) }, place.heightIn(min = 52.dp),
            enabled = !busy, spoken = stringResource(R.string.screen_more_spoken, name), color = colors.primary,
        )
    }
    val less: @Composable (Modifier) -> Unit = { place ->
        SideButton(
            stringResource(R.string.screen_less), { onAdd(-STEP) }, place.heightIn(min = 52.dp),
            enabled = !busy && shown.savedMinutes > 0, spoken = stringResource(R.string.screen_less_spoken, name),
        )
    }
    if (isCramped()) {
        more(Modifier.fillMaxWidth())
        less(Modifier.fillMaxWidth())
    } else {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            more(Modifier.weight(1f))
            less(Modifier.weight(1f))
        }
    }
    SideButton(
        if (shown.paused) stringResource(R.string.screen_resume, name) else stringResource(R.string.screen_pause),
        { onPause(!shown.paused) },
        Modifier.fillMaxWidth().heightIn(min = 52.dp),
        enabled = !busy,
        color = if (shown.paused) colors.primary else colors.error,
    )
}

@Composable
private fun UsedBar(shown: KidScreenTime) {
    val colors = MaterialTheme.colorScheme
    val share = if (shown.rules.dayLimit <= 0) 1f else (shown.usedToday.toFloat() / shown.rules.dayLimit).coerceIn(0f, 1f)
    val label = stringResource(R.string.screen_bar)
    Box(
        Modifier.fillMaxWidth().height(10.dp).clip(CircleShape).background(colors.surfaceContainerHighest)
            .semantics {
                contentDescription = label
                progressBarRangeInfo = ProgressBarRangeInfo(share, 0f..1f)
            },
    ) {
        // Amber past half the day's limit.
        if (share > 0) Box(Modifier.fillMaxWidth(share).fillMaxHeight().background(if (share > 0.5f) colors.tertiary else colors.primary))
    }
}

@Composable
internal fun Heading(text: String, detail: String? = null) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), Arrangement.SpaceBetween, Alignment.Bottom) {
        Text(text, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleLarge.copy(fontSize = 18.sp, lineHeight = 23.sp))
        if (detail != null) Text(detail, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun Rules(name: String, rules: ScreenRules, onEdit: (ScreenRules.() -> ScreenRules) -> Unit) {
    Heading(stringResource(R.string.screen_rules), stringResource(R.string.screen_rules_for, name))
    Panel {
        // A limit saved elsewhere that isn't one of the usual ones still shows as picked.
        val limits = (screenDayLimits + rules.dayLimit).distinct().sorted()
        val none = stringResource(R.string.screen_none)
        Choices(stringResource(R.string.screen_day_limit), limits, rules.dayLimit, { if (it == 0) none else it.toString() }) {
            onEdit { copy(dayLimit = it) }
        }
        val rates = (screenMinuteRates + rules.minutesPerPoint).distinct().sorted()
        val words = rates.associateWith { stringResource(R.string.screen_minutes_short, it) }
        Choices(stringResource(R.string.screen_point), rates, rules.minutesPerPoint, { words.getValue(it) }) {
            onEdit { copy(minutesPerPoint = it) }
        }
    }
}

/** A titled group of radio buttons, in fewer columns when large text needs the room. */
@Composable
internal fun <T> Choices(title: String, values: List<T>, picked: T, words: (T) -> String, columns: Int = 4, onPick: (T) -> Unit) {
    val colors = MaterialTheme.colorScheme
    Text(title, style = MaterialTheme.typography.titleLarge.copy(fontSize = 16.sp, lineHeight = 21.sp))
    val perRow = if (isCramped()) minOf(columns, 2) else columns
    Column(Modifier.selectableGroup().semantics { contentDescription = title }, Arrangement.spacedBy(8.dp)) {
        values.chunked(perRow).forEach { row ->
            Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(8.dp)) {
                row.forEach { value ->
                    val isOn = value == picked
                    Box(
                        Modifier.weight(1f).fillMaxHeight().heightIn(min = 48.dp)
                            .clip(MaterialTheme.shapes.medium)
                            .background(if (isOn) colors.tertiary else colors.surfaceContainerHighest)
                            .selectable(isOn, role = Role.RadioButton) { onPick(value) }
                            .padding(4.dp),
                        Alignment.Center,
                    ) {
                        Text(words(value), color = if (isOn) colors.onTertiary else colors.onSurface, style = MaterialTheme.typography.titleSmall)
                    }
                }
                repeat(perRow - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

private class Link(val title: String, val detail: String?, val open: () -> Unit)

@Composable
private fun Elsewhere(bedtime: Bedtime?, onBedtime: (() -> Unit)?, onTabletInternet: (() -> Unit)?, onRexBedtime: (() -> Unit)?) {
    val time = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT)
    val detail = when {
        bedtime == null -> null
        bedtime.enabled -> stringResource(R.string.screen_bedtime_times, time.format(bedtime.start), time.format(bedtime.end))
        else -> stringResource(R.string.screen_bedtime_off)
    }
    val links = listOfNotNull(
        onBedtime?.let { Link(stringResource(R.string.screen_bedtime), detail, it) },
        onTabletInternet?.let { Link(stringResource(R.string.screen_internet), null, it) },
        onRexBedtime?.let { Link(stringResource(R.string.screen_rex_bedtime), null, it) },
    )
    if (links.isEmpty()) return
    Heading(stringResource(R.string.screen_elsewhere))
    Panel {
        links.forEachIndexed { index, link ->
            if (index > 0) HorizontalDivider(color = MaterialTheme.colorScheme.surfaceContainerHighest)
            Column(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button, onClick = link.open), Arrangement.Center) {
                Text(link.title, style = MaterialTheme.typography.titleLarge.copy(fontSize = 16.sp, lineHeight = 21.sp))
                link.detail?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
        }
    }
}

@Composable
private fun LockMessage(message: String, onChange: (String) -> Unit) {
    val label = stringResource(R.string.screen_message)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label, Modifier.padding(horizontal = 4.dp), style = MaterialTheme.typography.titleSmall)
        OutlinedTextField(
            message,
            { onChange(it.take(ScreenRules.MESSAGE_LENGTH)) },
            Modifier.fillMaxWidth().semantics { contentDescription = label },
            placeholder = { Text(stringResource(R.string.screen_message_default)) },
            minLines = 2,
            textStyle = MaterialTheme.typography.bodyLarge,
        )
    }
}

private const val STEP = 15
