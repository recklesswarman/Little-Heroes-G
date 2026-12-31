package com.littleheroes.feature.inbox

import androidx.annotation.StringRes
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.SeriesStage
import com.littleheroes.core.data.ShopPart
import com.littleheroes.core.data.WeekTime
import com.littleheroes.core.data.WeeklyOverview
import com.littleheroes.core.data.WeeklySettings
import com.littleheroes.core.design.Panel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.text.NumberFormat
import java.time.DayOfWeek
import java.time.LocalDate

internal data class WeeklySettingsState(
    /** Null while loading. */
    val overview: WeeklyOverview? = null,
    val cantLoad: Reason? = null,
    val problem: Trouble? = null,
    val saving: Boolean = false,
)

internal class WeeklySettingsViewModel(private val services: HeroServices) : ViewModel() {
    private val work = MutableStateFlow(WeeklySettingsState())

    val state = combine(work, services.weeklyItems.overview.keepTrying()) { now, seen -> now.copy(overview = seen.value, cantLoad = seen.trouble) }
        .stateIn(viewModelScope, WhileShown, WeeklySettingsState())

    fun save(before: WeeklySettings, after: WeeklySettings) {
        if (work.value.saving || before == after) return
        work.update { it.copy(saving = true, problem = null) }
        viewModelScope.launch {
            try {
                services.weeklyItems.save(before, after)
            } catch (e: HeroException) {
                if (e.reason != Reason.Cancelled) work.update { it.copy(problem = e.trouble()) }
            } finally {
                work.update { it.copy(saving = false) }
            }
        }
    }
}

private enum class Setting { AskAt, MakeAt, Parts, MaxPrice }

/** Whether and when new shop items are made, for which parts of the shop, and what they may cost. Handles its own Back. */
@Composable
fun WeeklyItemsPage(services: HeroServices, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val model = viewModel { WeeklySettingsViewModel(services) }
    val state by model.state.collectAsStateWithLifecycle()
    var changing by rememberSaveable { mutableStateOf<Setting?>(null) }
    var themeOf by rememberSaveable { mutableStateOf<LocalDate?>(null) }
    themeOf?.let { week ->
        val leave = { themeOf = null }
        WeeklyPages(services, week, WeeklyStart.ThemeSet, leave, modifier, onOpenRewards = leave)
        return
    }

    val overview = state.overview
    WeeklyScreen(stringResource(R.string.weekly_settings), onBack, modifier) {
        if (overview == null) {
            if (state.cantLoad == null) Loading(stringResource(R.string.weekly_loading)) else Panel { Text(stringResource(R.string.weekly_settings_offline), style = MaterialTheme.typography.bodyLarge) }
            return@WeeklyScreen
        }
        val settings = overview.settings
        val ready = !state.saving
        Panel {
            Row(
                Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(settings.on, enabled = ready, role = Role.Switch) { model.save(settings, settings.copy(on = it)) },
                Arrangement.spacedBy(12.dp),
                Alignment.CenterVertically,
            ) {
                Text(stringResource(R.string.weekly_every_week), Modifier.weight(1f), style = RowTitle)
                Switch(settings.on, onCheckedChange = null, enabled = ready)
            }
        }
        Problem(state.problem)
        Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer) {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 2.dp)) {
                ValueRow(stringResource(R.string.weekly_ask_at), shortTime(settings.askAt), ready) { changing = Setting.AskAt }
                Line()
                ValueRow(stringResource(R.string.weekly_make_at), shortTime(settings.makeAt), ready) { changing = Setting.MakeAt }
                Line()
                val all = ShopPart.entries.size
                val parts = if (settings.parts.size == all) stringResource(R.string.weekly_all_parts, all) else stringResource(R.string.weekly_some_parts, settings.parts.size, all)
                ValueRow(stringResource(R.string.weekly_parts), parts, ready) { changing = Setting.Parts }
                Line()
                ValueRow(stringResource(R.string.weekly_max_price), coinWords(settings.maxPrice), ready) { changing = Setting.MaxPrice }
                // Until the items are made, the theme can still be changed.
                overview.series.lastOrNull { settings.on && (it.stage == SeriesStage.Ask || it.stage == SeriesStage.Set) }?.let { open ->
                    Line()
                    ValueRow(stringResource(R.string.weekly_theme_row), null, enabled = true) { themeOf = open.week }
                }
            }
        }
        Quiet(stringResource(R.string.weekly_settings_detail), Modifier.padding(horizontal = 4.dp))
        val save = { next: WeeklySettings ->
            changing = null
            model.save(settings, next)
        }
        val close = { changing = null }
        when (changing) {
            Setting.AskAt -> ChangeTime(R.string.weekly_ask_at, settings.askAt, { settings.copy(askAt = it) }, close, save)
            Setting.MakeAt -> ChangeTime(R.string.weekly_make_at, settings.makeAt, { settings.copy(makeAt = it) }, close, save)
            Setting.Parts -> ChangeParts(settings, close, save)
            Setting.MaxPrice -> ChangeMaxPrice(settings, close, save)
            null -> Unit
        }
    }
}

@Composable
private fun Line() = HorizontalDivider(color = MaterialTheme.colorScheme.surfaceContainerHighest)

@Composable
private fun ValueRow(title: String, value: String?, enabled: Boolean, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().clickable(enabled, role = Role.Button, onClick = onClick).heightIn(min = 56.dp).padding(vertical = 8.dp),
        Arrangement.spacedBy(8.dp),
        Alignment.CenterVertically,
    ) {
        // The value goes below the title when large text needs the room.
        FlowRow(Modifier.weight(1f), Arrangement.SpaceBetween) {
            Text(title, style = RowTitle)
            if (value != null) Text(value, style = MaterialTheme.typography.bodyLarge, color = colors.tertiary)
        }
        Surface(color = colors.surfaceContainer, contentColor = colors.onSurfaceVariant) { Picture(R.drawable.inbox_next, Modifier.size(20.dp)) }
    }
}

/** "Sat, 9:30 PM". */
@Composable
private fun shortTime(time: WeekTime) = stringResource(R.string.weekly_day_time, dayName(time, short = true), clockTime(time.time))

@Composable
private fun coinWords(price: Int) = pluralStringResource(R.plurals.weekly_coins, price, NumberFormat.getIntegerInstance().format(price))

@Composable
private fun ChangeSetting(@StringRes title: Int, canSave: Boolean, onClose: () -> Unit, onSave: () -> Unit, content: @Composable () -> Unit) = AlertDialog(
    onDismissRequest = onClose,
    title = { Text(stringResource(title)) },
    text = { Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(12.dp)) { content() } },
    confirmButton = { TextButton(onSave, enabled = canSave) { Text(stringResource(R.string.weekly_save)) } },
    dismissButton = { TextButton(onClose) { Text(stringResource(R.string.weekly_cancel)) } },
)

/** A day, and a time in half hours, because the server looks every half hour. */
@Composable
private fun ChangeTime(@StringRes title: Int, start: WeekTime, after: (WeekTime) -> WeeklySettings, onClose: () -> Unit, onSave: (WeeklySettings) -> Unit) {
    var day by rememberSaveable { mutableStateOf(start.day) }
    var time by rememberSaveable { mutableStateOf(start.time) }
    val next = after(WeekTime(day, time))
    ChangeSetting(title, next.timesFit, onClose, { onSave(next) }) {
        FlowRow(Modifier.selectableGroup(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp)) {
            // Sunday first, as on the calendars here.
            for (each in listOf(DayOfWeek.SUNDAY) + (DayOfWeek.entries - DayOfWeek.SUNDAY)) {
                Choice(dayName(WeekTime(each, time), short = true), each == day, Modifier.selectable(each == day, role = Role.RadioButton) { day = each })
            }
        }
        // Midnight follows 11:30 PM, still on the day that is picked.
        Stepper(stringResource(R.string.weekly_time), canLess = true, canMore = true, onTurn = { up -> time = time.plusMinutes(if (up) 30 else -30) }) {
            Text(clockTime(time), it, style = RowTitle)
        }
        if (!next.timesFit) Text(stringResource(R.string.weekly_times_apart), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
    }
}

@Composable
private fun ChangeParts(settings: WeeklySettings, onClose: () -> Unit, onSave: (WeeklySettings) -> Unit) {
    var keys by rememberSaveable { mutableStateOf(settings.parts.map { it.name }) }
    val parts = remember(keys) { ShopPart.entries.filter { it.name in keys }.toSet() }
    ChangeSetting(R.string.weekly_parts, parts.isNotEmpty(), onClose, { onSave(settings.copy(parts = parts)) }) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            ShopPart.entries.forEach { part ->
                val isOn = part in parts
                Choice(partName(part), isOn, Modifier.toggleable(isOn, role = Role.Checkbox) { on -> keys = if (on) keys + part.name else keys - part.name })
            }
        }
        if (parts.isEmpty()) Text(stringResource(R.string.weekly_one_part), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
    }
}

@Composable
private fun ChangeMaxPrice(settings: WeeklySettings, onClose: () -> Unit, onSave: (WeeklySettings) -> Unit) {
    var price by rememberSaveable { mutableIntStateOf(settings.maxPrice) }
    val step = WeeklySettings.PRICE_STEP
    ChangeSetting(R.string.weekly_max_price, canSave = true, onClose, { onSave(settings.copy(maxPrice = price)) }) {
        Stepper(
            stringResource(R.string.weekly_price),
            canLess = price > WeeklySettings.PRICES.first,
            canMore = price < WeeklySettings.PRICES.last,
            onTurn = { up -> price = (price + if (up) step else -step).coerceIn(WeeklySettings.PRICES) },
        ) { Coins(price, RowTitle, it) }
    }
}
