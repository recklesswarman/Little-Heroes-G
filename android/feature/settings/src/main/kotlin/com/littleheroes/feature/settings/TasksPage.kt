package com.littleheroes.feature.settings

import androidx.activity.compose.BackHandler
import androidx.annotation.StringRes
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.ChoreKind
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.ParentChore
import com.littleheroes.core.data.Reminder
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.SideButton

private const val LIST = ""
private const val ADD = "add"
private const val ROUTINES = "routines"

/** The parent's "Tasks and routines". Handles its own Back. [onSongs] opens the brushing songs. */
@Composable
fun TasksPage(services: HeroServices, onBack: () -> Unit, onSongs: () -> Unit, modifier: Modifier = Modifier) {
    val model = viewModel { TasksViewModel(services) }
    val state by model.state.collectAsStateWithLifecycle()
    // "", "add", "routines", or a chore's kind and ID.
    var open by rememberSaveable { mutableStateOf(LIST) }
    val goTo = { page: String ->
        model.leftPage()
        open = page
    }
    // The list keeps the note about what was just done.
    val up = { open = LIST }
    val back = { goTo(LIST) }
    BackHandler(enabled = open != LIST, onBack = back)
    when (open) {
        LIST -> TaskList(state, model::retry, goTo, onBack, modifier)
        ADD -> ChorePage(state, model, newChore(model.newId), isNew = true, up, back, modifier)
        ROUTINES -> RoutinesPage(state, model, onSongs, back, modifier)
        else -> {
            val chore = state.chores.value?.find { key(it) == open }
            if (chore == null) {
                // Deleted, here or on another phone.
                if (state.chores.value != null) LaunchedEffect(Unit) { up() }
                SettingsPage(stringResource(R.string.tasks_title), back, modifier) { Panel { NotReady(state.chores, model::retry) } }
            } else {
                ChorePage(state, model, chore, isNew = false, up, back, modifier)
            }
        }
    }
}

private fun key(chore: ParentChore) = "${chore.kind.key}:${chore.id}"

@Composable
private fun TaskList(state: TasksState, onRetry: () -> Unit, onOpen: (String) -> Unit, onBack: () -> Unit, modifier: Modifier) {
    var kid by rememberSaveable { mutableStateOf<String?>(null) }
    SettingsPage(stringResource(R.string.tasks_title), onBack, modifier) {
        MainButton(stringResource(R.string.tasks_add), { onOpen(ADD) }, Modifier.fillMaxWidth())
        state.note?.let { Message(it) }
        val all = state.chores.value
        if (all == null) {
            Panel { NotReady(state.chores, onRetry) }
        } else {
            if (state.kids.size > 1) {
                FlowRow {
                    Chip(stringResource(R.string.tasks_all_kids), kid == null, true) { kid = null }
                    state.kids.forEach { child -> Chip(child.name, kid == child.id, true) { kid = child.id } }
                }
            }
            val shown = all.filter { chore -> chore.heroIds.isEmpty() || kid == null || kid in chore.heroIds }
            Section(R.string.tasks_set_time, shown.filter { it.kind == ChoreKind.Chore }, state.kids, onOpen)
            Section(R.string.tasks_any_time, shown.filter { it.kind == ChoreKind.Habit }, state.kids, onOpen)
        }
        Panel { LinkRow(stringResource(R.string.routines_title), stringResource(R.string.routines_detail)) { onOpen(ROUTINES) } }
    }
}

@Composable
private fun Section(@StringRes title: Int, chores: List<ParentChore>, kids: List<Kid>, onOpen: (String) -> Unit) {
    Text(stringResource(title), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
    if (chores.isEmpty()) {
        Hint(stringResource(R.string.tasks_none))
        return
    }
    Panel {
        chores.forEachIndexed { index, chore ->
            if (index > 0) Divider()
            Column(
                Modifier.fillMaxWidth().clickable(role = Role.Button) { onOpen(key(chore)) }.heightIn(min = 60.dp).padding(vertical = 4.dp),
            ) {
                Text(chore.title, style = RowTitle)
                val whenDue = chore.timeWindow.ifBlank { stringResource(R.string.tasks_every_day) }
                Quiet(if (chore.schoolDaysOnly) stringResource(R.string.tasks_school_days_when, whenDue) else whenDue)
                val who = kids.filter { it.id in chore.heroIds }.joinToString { it.name }.ifEmpty { stringResource(R.string.tasks_everyone) }
                Quiet(stringResource(R.string.tasks_pays_summary, chore.coins, chore.points, who))
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ChorePage(
    state: TasksState,
    model: TasksViewModel,
    saved: ParentChore,
    isNew: Boolean,
    onDone: () -> Unit,
    onBack: () -> Unit,
    modifier: Modifier,
) {
    var kind by rememberSaveable { mutableStateOf(saved.kind) }
    var title by rememberSaveable { mutableStateOf(saved.title) }
    var description by rememberSaveable { mutableStateOf(saved.description) }
    var time by rememberSaveable { mutableStateOf(saved.timeWindow) }
    var schoolDays by rememberSaveable { mutableStateOf(saved.schoolDaysOnly) }
    // Everyone is saved as no kid picked, and shows as all of them.
    var picked by rememberSaveable { mutableStateOf(saved.heroIds.toList()) }
    var coins by rememberSaveable { mutableStateOf(saved.coins) }
    var points by rememberSaveable { mutableStateOf(saved.points) }
    var icon by rememberSaveable { mutableStateOf(saved.icon) }
    var deleting by rememberSaveable { mutableStateOf(false) }
    val before = rememberSaveable { state.done }
    if (state.done > before) {
        LaunchedEffect(Unit) { onDone() }
        return
    }
    val heroIds = if (picked.isEmpty()) state.kids.map { it.id }.toSet() else picked.toSet()
    val timeWindow = if (kind == ChoreKind.Habit) saved.timeWindow.takeIf { !isNew && saved.kind == kind } ?: DAILY else time.trim()
    val changed = saved.copy(
        kind = kind, title = title.trim(), description = description.trim(), timeWindow = timeWindow, schoolDaysOnly = schoolDays,
        heroIds = picked.toSet(), coins = coins, points = points, icon = icon,
    )

    SettingsPage(if (isNew) stringResource(R.string.tasks_add) else saved.title, onBack, modifier) {
        OutlinedTextField(title, { title = it.take(80) }, Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.tasks_what)) }, singleLine = true)
        OutlinedTextField(description, { description = it.take(200) }, Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.tasks_how)) })
        if (isNew) {
            Choices(
                R.string.tasks_kind,
                listOf(
                    Triple(ChoreKind.Chore, R.string.tasks_kind_set, R.string.tasks_kind_set_detail),
                    Triple(ChoreKind.Habit, R.string.tasks_kind_any, R.string.tasks_kind_any_detail),
                ),
                kind,
            ) { kind = it }
        }
        if (kind == ChoreKind.Chore) {
            OutlinedTextField(time, { time = it.take(40) }, Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.tasks_time)) }, singleLine = true)
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Chip(stringResource(R.string.tasks_every_day), !schoolDays, true) { schoolDays = false }
            Chip(stringResource(R.string.tasks_school_days), schoolDays, true) { schoolDays = true }
        }
        Text(stringResource(R.string.tasks_for), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            state.kids.forEach { child ->
                Chip(child.name, child.id in heroIds, true) {
                    // The last kid can't be taken off: a chore is always for someone.
                    val next = if (child.id in heroIds) heroIds - child.id else heroIds + child.id
                    if (next.isNotEmpty()) picked = if (next.size == state.kids.size) emptyList() else next.toList()
                }
            }
        }
        Panel {
            Text(stringResource(R.string.tasks_pays), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
            Stepper(R.string.kids_coins, coins, PAY_STEP) { coins = it.coerceAtMost(MAX_PAY) }
            Quiet(stringResource(R.string.tasks_coins_when))
            Stepper(R.string.kids_points, points, PAY_STEP) { points = it.coerceAtMost(MAX_PAY) }
            Quiet(stringResource(R.string.tasks_points_when))
        }
        if (isNew) {
            Text(stringResource(R.string.tasks_picture), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                NEW_ICONS.forEach { (name, label) -> Chip(stringResource(label), icon == name, true) { icon = name } }
            }
        }
        state.note?.let { Message(it) }
        MainButton(
            stringResource(if (isNew) R.string.tasks_add_yes else R.string.kids_save), { model.save(changed) }, Modifier.fillMaxWidth(),
            enabled = changed.title.isNotEmpty() && (isNew || changed != saved), busy = state.busy,
        )
        if (!isNew) {
            SideButton(
                stringResource(R.string.tasks_delete), { deleting = true }, Modifier.fillMaxWidth(),
                enabled = !state.busy, color = MaterialTheme.colorScheme.error,
            )
        }
    }
    if (deleting) {
        Question(
            title = stringResource(R.string.tasks_delete_question, saved.title),
            detail = stringResource(R.string.tasks_delete_detail),
            yes = stringResource(R.string.tasks_delete_yes),
            onYes = {
                deleting = false
                model.remove(saved)
            },
            onNo = { deleting = false },
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RoutinesPage(state: TasksState, model: TasksViewModel, onSongs: () -> Unit, onBack: () -> Unit, modifier: Modifier) {
    SettingsPage(stringResource(R.string.routines_title), onBack, modifier) {
        state.note?.let { Message(it) }
        val routines = state.routines.value
        if (routines == null) {
            Panel { NotReady(state.routines, model::retry) }
            return@SettingsPage
        }
        Text(stringResource(R.string.routines_remind), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
        Panel {
            state.kids.forEach { kid ->
                Text(kid.name, style = RowTitle)
                val on = routines.reminders[kid.id].orEmpty()
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Reminder.entries.forEach { reminder ->
                        val label = stringResource(if (reminder == Reminder.Floss) R.string.routines_floss else R.string.routines_mouthwash)
                        Chip(label, reminder in on, true) { model.setReminder(kid, reminder, reminder !in on) }
                    }
                }
            }
        }
        Setting(
            R.string.routines_length, routines.battleSeconds,
            listOf(60 to R.string.routines_1_minute, 120 to R.string.routines_2_minutes, 180 to R.string.routines_3_minutes),
            model::setBattleSeconds,
        )
        Setting(
            R.string.routines_camera, routines.cameraSensitivity,
            listOf("low" to R.string.routines_low, "medium" to R.string.routines_medium, "high" to R.string.routines_high),
            model::setCamera,
        )
        Hint(stringResource(R.string.routines_camera_detail))
        Panel { LinkRow(stringResource(R.string.songs_link), null, onSongs) }
        Setting(
            R.string.routines_timers, routines.timers,
            listOf("standard" to R.string.routines_normal, "extended" to R.string.routines_longer, "off" to R.string.routines_off),
            model::setTimers,
        )
        Hint(stringResource(R.string.routines_timers_detail))
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun <T> Setting(@StringRes title: Int, picked: T, choices: List<Pair<T, Int>>, onPick: (T) -> Unit) {
    Text(stringResource(title), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        choices.forEach { (value, label) -> Chip(stringResource(label), value == picked, true) { if (value != picked) onPick(value) } }
    }
}

private const val DAILY = "Daily"
private const val PAY_STEP = 5L
private const val MAX_PAY = 500L
