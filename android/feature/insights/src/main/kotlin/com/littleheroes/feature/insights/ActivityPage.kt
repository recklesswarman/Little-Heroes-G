package com.littleheroes.feature.insights

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.ChangeKind
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.ParentNote
import com.littleheroes.core.data.Records
import com.littleheroes.core.data.TaskRecord
import com.littleheroes.core.data.TaskStatus
import com.littleheroes.core.data.WalletChange
import com.littleheroes.core.design.EmptyState
import com.littleheroes.core.design.SideButton
import kotlinx.coroutines.flow.catch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

internal enum class Shown { All, Tasks, Coins }

/** One line of the page. */
internal sealed interface Happening {
    val kidId: String
    val day: LocalDate
    val at: Instant?

    data class Task(val record: TaskRecord) : Happening {
        override val kidId get() = record.kidId
        override val day get() = record.day
        override val at get() = record.at
    }

    data class Line(val note: ParentNote, override val kidId: String) : Happening {
        override val day get() = note.day
        override val at get() = note.at
    }

    data class Money(val change: WalletChange) : Happening {
        override val kidId get() = change.kidId
        override val day get() = change.day
        override val at get() = change.at
    }
}

private val TASK_CHANGES = setOf(ChangeKind.Earned, ChangeKind.Approved, ChangeKind.TakenBack)

/** Newest first. "All" leaves out what a task's own line already says. */
internal fun Records.happenings(kidId: String?, shown: Shown): List<Happening> {
    val done = if (shown == Shown.Coins) emptyList() else tasks.map(Happening::Task)
    val money = changes.filter {
        when (shown) {
            Shown.All -> it.kind !in TASK_CHANGES
            Shown.Tasks -> false
            Shown.Coins -> it.coins != 0L || it.points != 0L
        }
    }.map(Happening::Money)
    // The history names the kid; "All" alone shows it.
    val history = if (shown != Shown.All) emptyList() else notes.map { note ->
        Happening.Line(note, kids.find { it.kid.name == note.kidName }?.kid?.id.orEmpty())
    }
    return (done + money + history)
        .filter { kidId == null || it.kidId.isEmpty() || it.kidId == kidId }
        .sortedWith(compareByDescending<Happening> { it.day }.thenByDescending { it.at ?: Instant.EPOCH })
}

private const val PAGE = 20

/** Everything that happened, from the family's task records and the server's wallet records. */
@Composable
fun ActivityPage(services: HeroServices, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val model = viewModel { RecordsViewModel(services) }
    val state by model.state.collectAsStateWithLifecycle()
    // Names for what was bought or traded. An item that is gone is called by what it was.
    val rewards by remember(services) { services.rewards.rewards.catch { } }.collectAsStateWithLifecycle(emptyList())
    val items by remember(services) { services.rewards.shopItems.catch { } }.collectAsStateWithLifecycle(emptyList())
    var shown by rememberSaveable { mutableStateOf(Shown.All) }
    var count by rememberSaveable { mutableIntStateOf(PAGE) }
    InsightPage(stringResource(R.string.activity_title), onBack, modifier) {
        val records = state.records
        if (records == null) {
            NotReady(state.offline, model::retry)
            return@InsightPage
        }
        val kidId = state.kidId.takeIf { id -> records.kids.any { it.kid.id == id } }
        KidPicks(records.kids.map { it.kid }, kidId) {
            model.pickKid(it)
            count = PAGE
        }
        val words = mapOf(
            Shown.All to stringResource(R.string.activity_all),
            Shown.Tasks to stringResource(R.string.activity_tasks),
            Shown.Coins to stringResource(R.string.activity_coins),
        )
        Picks(stringResource(R.string.activity_show), Shown.entries.toList(), shown, { words.getValue(it) }) {
            shown = it
            count = PAGE
        }
        val all = records.happenings(kidId, shown)
        if (all.isEmpty()) {
            EmptyState(stringResource(R.string.activity_nothing), stringResource(R.string.activity_nothing_detail))
            return@InsightPage
        }
        val names = records.kids.associate { it.kid.id to it.kid.name }
        val titles = rewards.associate { it.id to it.title } + items.associate { it.id to it.title }
        val tasks = records.tasks.associate { it.id to it.title }
        all.take(count).groupBy { it.day }.forEach { (day, lines) ->
            Text(
                when (day) {
                    records.today -> stringResource(R.string.activity_today)
                    records.today.minusDays(1) -> stringResource(R.string.activity_yesterday)
                    else -> DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).format(day)
                },
                Modifier.padding(start = 4.dp).semantics { heading() },
                style = MaterialTheme.typography.titleLarge.copy(fontSize = 18.sp, lineHeight = 23.sp),
            )
            Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer) {
                Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
                    lines.forEachIndexed { index, line ->
                        if (index > 0) HorizontalDivider(color = MaterialTheme.colorScheme.surfaceContainerHighest)
                        val name = names[line.kidId] ?: stringResource(R.string.activity_a_kid)
                        when (line) {
                            is Happening.Task -> TaskLine(name, line.record)
                            is Happening.Money -> MoneyLine(name, line.change, titles, tasks)
                            is Happening.Line -> Line(
                                line.note.action,
                                listOf(detail(line.note.at, coins = 0, points = 0), line.note.detail).filter { it.isNotEmpty() }.joinToString(),
                                status = null,
                                MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }
        }
        if (all.size > count) {
            SideButton(stringResource(R.string.activity_more), { count += PAGE }, Modifier.fillMaxWidth())
        }
    }
}

@Composable
private fun TaskLine(name: String, record: TaskRecord) {
    val colors = MaterialTheme.colorScheme
    val (status, color) = when (record.status) {
        TaskStatus.Done -> R.string.activity_done to colors.primary
        TaskStatus.Waiting -> R.string.activity_waiting to colors.secondary
        TaskStatus.Refused -> R.string.activity_sent_back to colors.error
    }
    Line(
        stringResource(R.string.activity_task, name, record.title),
        detail(record.at, coins = 0, points = if (record.status == TaskStatus.Refused) 0 else record.points),
        stringResource(status),
        color,
    )
}

@Composable
private fun MoneyLine(name: String, change: WalletChange, titles: Map<String, String>, tasks: Map<String, String>) {
    val item = titles[change.itemId]
    val words = when (change.kind) {
        ChangeKind.Earned -> tasks[change.taskId]?.let { stringResource(R.string.activity_earned_for, name, it) }
            ?: stringResource(R.string.activity_earned, name)
        ChangeKind.Approved -> stringResource(R.string.activity_approved, name)
        ChangeKind.TakenBack -> stringResource(R.string.activity_taken_back, name)
        ChangeKind.Traded -> stringResource(R.string.activity_traded, name, item ?: stringResource(R.string.activity_a_reward))
        ChangeKind.TradeRefused -> stringResource(R.string.activity_refused, name, item ?: stringResource(R.string.activity_a_reward))
        ChangeKind.Bought -> stringResource(R.string.activity_bought, name, item ?: stringResource(R.string.activity_an_item))
        ChangeKind.ByParent -> stringResource(R.string.activity_by_parent, name)
        ChangeKind.Other -> stringResource(R.string.activity_other, name)
    }
    val colors = MaterialTheme.colorScheme
    val spent = change.coins < 0 || change.points < 0
    val (status, color) = when {
        change.kind == ChangeKind.TradeRefused -> R.string.activity_sent_back to colors.error
        spent -> R.string.activity_paid to colors.primary
        else -> R.string.activity_got to colors.primary
    }
    Line(words, detail(change.at, change.coins, change.points), stringResource(status), color)
}

/** "7:42 AM, 20 coins, 10 points". What was paid shows without a minus: the words say which way it went. */
@Composable
private fun detail(at: Instant?, coins: Long, points: Long): String = listOfNotNull(
    at?.let { DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).format(it.atZone(ZoneId.systemDefault())) },
    coins.takeIf { it != 0L }?.let { amount(R.plurals.activity_coin_count, it) },
    points.takeIf { it != 0L }?.let { amount(R.plurals.activity_point_count, it) },
).joinToString()

@Composable
private fun amount(words: Int, value: Long): String {
    val size = kotlin.math.abs(value).coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
    return pluralStringResource(words, size, size.toString())
}

@Composable
private fun Line(title: String, detail: String, status: String?, color: androidx.compose.ui.graphics.Color) {
    val content: @Composable (Modifier) -> Unit = { place ->
        Column(place) {
            Text(title, style = MaterialTheme.typography.titleLarge.copy(fontSize = 16.sp, lineHeight = 21.sp))
            Text(detail, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
    val row = Modifier.fillMaxWidth().heightIn(min = 68.dp).semantics(mergeDescendants = true) {}.padding(vertical = 8.dp)
    if (isCramped()) {
        Column(row) {
            content(Modifier)
            if (status != null) Text(status, style = MaterialTheme.typography.bodyMedium, color = color)
        }
    } else {
        Row(row, Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
            content(Modifier.weight(1f))
            if (status != null) Text(status, style = MaterialTheme.typography.bodyMedium, color = color)
        }
    }
}
