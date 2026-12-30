package com.littleheroes.feature.insights

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.design.EmptyState
import com.littleheroes.core.design.Panel
import java.time.LocalDate
import java.time.format.TextStyle

/** What the kids did, from the family's records. A link shows only when the caller says how to open it. */
@Composable
fun ProgressPage(
    services: HeroServices,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    onActivity: (() -> Unit)? = null,
    onCoaching: (() -> Unit)? = null,
) {
    val model = viewModel { RecordsViewModel(services) }
    val state by model.state.collectAsStateWithLifecycle()
    InsightPage(stringResource(R.string.progress_title), onBack, modifier) {
        val records = state.records
        if (records == null) {
            NotReady(state.offline, model::retry)
        } else if (records.kids.isEmpty()) {
            EmptyState(stringResource(R.string.insight_no_kids), stringResource(R.string.insight_no_kids_detail))
        } else {
            val kidId = state.kidId.takeIf { id -> records.kids.any { it.kid.id == id } }
            KidPicks(records.kids.map { it.kid }, kidId, model::pickKid)
            val week = stringResource(R.string.insight_week)
            val month = stringResource(R.string.insight_month)
            Picks(stringResource(R.string.insight_days), listOf(7, 30), state.days, { if (it == 7) week else month }, model::pickDays)
            val progress = records.progress(kidId, state.days)
            Numbers(progress)
            Panel {
                Title(stringResource(R.string.insight_tasks), stringResource(R.string.insight_tasks_detail))
                Bars(progress.days.map { Bar(it.day, it.percent, (it.percent ?: 0) / 100f) }) { name, percent ->
                    stringResource(R.string.insight_bar_value, name, percent)
                }
                Quiet(stringResource(R.string.insight_dash))
            }
            Panel {
                Title(
                    stringResource(R.string.insight_screen),
                    pluralStringResource(R.plurals.insight_used, progress.usedToday, progress.usedToday, progress.dayLimit),
                )
                val earned = progress.earnedMinutes.coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
                Text(pluralStringResource(R.plurals.insight_earned, earned, earned), style = MaterialTheme.typography.bodyLarge)
                val full = maxOf(progress.dayLimit, progress.played.maxOf { it.minutes ?: 0 }, 1)
                Bars(progress.played.map { Bar(it.day, it.minutes, (it.minutes ?: 0) / full.toFloat()) }) { name, minutes ->
                    pluralStringResource(R.plurals.insight_bar_minutes, minutes, name, minutes)
                }
                Quiet(stringResource(R.string.insight_used_detail))
            }
            Links(onActivity, onCoaching)
        }
    }
}

@Composable
private fun Title(title: String, detail: String) {
    Column {
        Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge.copy(fontSize = 16.sp, lineHeight = 21.sp))
        Quiet(detail)
    }
}

@Composable
internal fun Quiet(text: String) = Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)

@Composable
private fun Numbers(progress: Progress) {
    val items = listOf(
        progress.points to R.string.insight_points,
        progress.coins to R.string.insight_coins,
        progress.streak.toLong() to R.string.insight_streak,
    )
    val one: @Composable (Pair<Long, Int>, Modifier) -> Unit = { (value, label), place ->
        Column(
            place.clip(MaterialTheme.shapes.medium).background(MaterialTheme.colorScheme.surfaceContainerLow)
                .semantics(mergeDescendants = true) {}.padding(vertical = 10.dp, horizontal = 4.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(value.toString(), style = MaterialTheme.typography.titleLarge)
            Quiet(stringResource(label))
        }
    }
    if (isCramped()) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { items.forEach { one(it, Modifier.fillMaxWidth()) } }
    } else {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { items.forEach { one(it, Modifier.weight(1f)) } }
    }
}

/** [value] is null for a day with no record. [share] is how much of the full height the bar takes. */
private class Bar(val day: LocalDate, val value: Int?, val share: Float)

/** One bar a day. TalkBack reads the days as one list, each as [say] puts it. */
@Composable
private fun Bars(days: List<Bar>, say: @Composable (name: String, value: Int) -> String) {
    val colors = MaterialTheme.colorScheme
    val locale = LocalConfiguration.current.locales[0]
    val names = days.map { it.day.dayOfWeek.getDisplayName(TextStyle.SHORT, locale) to "${it.day.monthValue}/${it.day.dayOfMonth}" }
    val spoken = days.mapIndexed { index, day ->
        val name = if (days.size > 7) names[index].second else names[index].first
        day.value?.let { say(name, it) } ?: stringResource(R.string.insight_bar_none, name)
    }.joinToString()
    // Numbers and names fit under seven bars, not under thirty.
    val labelled = days.size <= 7 && !isCramped()
    Row(
        Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = spoken },
        Arrangement.spacedBy(if (days.size > 7) 2.dp else 4.dp),
        Alignment.Bottom,
    ) {
        days.forEachIndexed { index, day ->
            Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp, Alignment.Bottom), Alignment.CenterHorizontally) {
                if (labelled) Text(day.value?.toString() ?: "–", style = MaterialTheme.typography.bodyMedium)
                Box(
                    Modifier.widthIn(max = 26.dp).fillMaxWidth()
                        // A day with 0 keeps a sliver of green, so it differs from a day with no record.
                        .height((day.share * 104).coerceAtLeast(3f).dp)
                        .clip(RoundedCornerShape(topStart = 8.dp, topEnd = 8.dp, bottomStart = 3.dp, bottomEnd = 3.dp))
                        .background(if (day.value == null) colors.surfaceContainerHighest else colors.primary),
                )
                if (labelled) Quiet(names[index].first)
            }
        }
    }
    if (!labelled) {
        Row(Modifier.fillMaxWidth().clearAndSetSemantics {}, Arrangement.SpaceBetween) {
            Quiet(names.first().second)
            Quiet(names.last().second)
        }
    }
}

@Composable
private fun Links(onActivity: (() -> Unit)?, onCoaching: (() -> Unit)?) {
    val links = listOfNotNull(
        onActivity?.let { Triple(R.string.insight_activity, R.string.insight_activity_detail, it) },
        onCoaching?.let { Triple(R.string.insight_coaching, R.string.insight_coaching_detail, it) },
    )
    if (links.isEmpty()) return
    Panel {
        links.forEachIndexed { index, (title, detail, open) ->
            if (index > 0) HorizontalDivider(color = MaterialTheme.colorScheme.surfaceContainerHighest)
            Column(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button, onClick = open), Arrangement.Center) {
                Text(stringResource(title), style = MaterialTheme.typography.titleLarge.copy(fontSize = 16.sp, lineHeight = 21.sp))
                Quiet(stringResource(detail))
            }
        }
    }
}
