package com.littleheroes.feature.screentime

import android.content.ClipData
import android.text.format.DateFormat
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimeInput
import androidx.compose.material3.TimePickerDialog
import androidx.compose.material3.TimePickerDisplayMode
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.material3.isInputValid
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.toClipEntry
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.InternetAnswer
import com.littleheroes.core.data.InternetReason
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.MAX_TABLETS
import com.littleheroes.core.data.ManagedTablet
import com.littleheroes.core.data.SeenDevice
import com.littleheroes.core.data.TabletAction
import com.littleheroes.core.data.TabletInternet
import com.littleheroes.core.data.YouTubeFilter
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.ScrollingPage
import com.littleheroes.core.design.SideButton
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

/** The kids' tablets' internet. Its own "Add a tablet" page is inside it. */
@Composable
fun TabletInternetPage(services: HeroServices, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val model = viewModel { TabletInternetViewModel(services) }
    val state by model.state.collectAsStateWithLifecycle()
    val new = state.adding
    val internet = state.internet
    if (new != null && internet != null) {
        BackHandler(onBack = model::stopAdding)
        AddTablet(state, new, internet, model, modifier)
        return
    }
    ScrollingPage(modifier.fillMaxSize()) {
        PageHeader(stringResource(R.string.net_title), onBack = onBack)
        Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 24.dp), Arrangement.spacedBy(14.dp)) {
            Quiet(stringResource(R.string.net_intro))
            state.note?.let { Notice(stringResource(it.text), isError = it.isError) }
            when (val answer = state.answer) {
                null -> Waiting()
                InternetAnswer.NoAnswer -> Unreachable(stringResource(R.string.net_no_answer), model::look, state.busy)
                InternetAnswer.NotSetUp -> Unreachable(stringResource(R.string.net_not_set_up), model::look, state.busy)
                is InternetAnswer.Ready -> Tablets(answer.internet, state, model)
            }
        }
    }
}

@Composable
private fun Waiting() {
    Column(Modifier.fillMaxWidth().padding(24.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
        CircularProgressIndicator()
        Quiet(stringResource(R.string.net_looking))
    }
}

@Composable
private fun Unreachable(words: String, onRetry: () -> Unit, busy: Boolean) = Panel {
    Text(words, style = MaterialTheme.typography.bodyLarge)
    SideButton(stringResource(R.string.screen_retry), onRetry, enabled = !busy)
}

@Composable
private fun Quiet(text: String) =
    Text(text, Modifier.padding(horizontal = 4.dp), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)

@Composable
private fun Tablets(internet: TabletInternet, state: InternetState, model: TabletInternetViewModel) {
    var removing by remember { mutableStateOf<ManagedTablet?>(null) }
    var removingAll by remember { mutableStateOf(false) }
    var timing by remember { mutableStateOf<ManagedTablet?>(null) }
    val enabled = !state.busy
    if (!internet.working) Notice(stringResource(R.string.net_filter_problem), isError = true)
    if (internet.skipped.isNotEmpty()) Notice(stringResource(R.string.net_skipped, internet.skipped.joinToString()), isError = true)
    if (internet.tablets.isEmpty()) Quiet(stringResource(R.string.net_no_tablets))
    internet.tablets.forEach { tablet ->
        TabletCard(tablet, state.kids, internet, enabled, model::act, { timing = tablet }, { removing = tablet })
    }
    if (internet.tablets.size < MAX_TABLETS) {
        SideButton(stringResource(R.string.net_add), model::startAdding, Modifier.fillMaxWidth().heightIn(min = 52.dp), enabled = enabled)
    }
    Heading(stringResource(R.string.net_every))
    val settings = internet.settings
    Panel {
        val words = mapOf(
            YouTubeFilter.Strict to stringResource(R.string.net_strict),
            YouTubeFilter.Moderate to stringResource(R.string.net_moderate),
            YouTubeFilter.Off to stringResource(R.string.net_filter_off),
        )
        Choices(
            stringResource(R.string.net_youtube), YouTubeFilter.entries.toList(), settings.youtube, { words.getValue(it) },
            columns = 3,
        ) { if (enabled && it != settings.youtube) model.change(settings.copy(youtube = it)) }
    }
    Panel {
        Toggle(stringResource(R.string.net_safe_search), stringResource(R.string.net_safe_search_detail), settings.safeSearch, enabled) {
            model.change(settings.copy(safeSearch = it))
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.surfaceContainerHighest)
        Toggle(stringResource(R.string.net_alerts), stringResource(R.string.net_alerts_detail), settings.alerts, enabled) {
            model.change(settings.copy(alerts = it))
        }
    }
    SideButton(
        stringResource(R.string.net_remove_all), { removingAll = true }, Modifier.fillMaxWidth().heightIn(min = 52.dp),
        enabled = enabled, color = MaterialTheme.colorScheme.error,
    )
    removing?.let { tablet ->
        Question(
            stringResource(R.string.net_remove_question, tablet.name),
            stringResource(R.string.net_remove_detail),
            onNo = { removing = null },
        ) {
            removing = null
            model.remove(tablet)
        }
    }
    if (removingAll) {
        Question(
            stringResource(R.string.net_remove_all_question),
            stringResource(R.string.net_remove_all_detail),
            onNo = { removingAll = false },
        ) {
            removingAll = false
            model.removeAll()
        }
    }
    timing?.let { tablet ->
        PickMorning(tablet.onAt, onCancel = { timing = null }) {
            timing = null
            model.setMorning(tablet, it)
        }
    }
}

@Composable
private fun TabletCard(
    tablet: ManagedTablet,
    kids: List<Kid>,
    internet: TabletInternet,
    enabled: Boolean,
    onAct: (TabletAction, String) -> Unit,
    onMorning: () -> Unit,
    onRemove: () -> Unit,
) = Panel {
    val colors = MaterialTheme.colorScheme
    val index = kids.indexOfFirst { it.id == tablet.kidId }
    Row(Modifier.semantics(mergeDescendants = true) {}, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        if (index >= 0) KidLetter(kids[index].name, index)
        Column(Modifier.weight(1f)) {
            Text(tablet.name, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge.copy(fontSize = 16.sp, lineHeight = 21.sp))
            val device = internet.devices?.find { it.client.equals(tablet.client, ignoreCase = true) }
            Text(seen(device?.name ?: tablet.client, tablet.lastSeen), style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
        }
    }
    Text(status(tablet), style = MaterialTheme.typography.bodyLarge, color = if (tablet.online) colors.primary else colors.secondary)
    val name = tablet.name
    val button: @Composable (Int, TabletAction, Modifier) -> Unit = { text, action, place ->
        val words = stringResource(text)
        SideButton(
            words, { onAct(action, tablet.id) }, place.heightIn(min = 48.dp), enabled = enabled,
            spoken = stringResource(R.string.net_for_tablet, words, name),
            color = when (action) {
                TabletAction.Off -> colors.error
                TabletAction.On -> colors.primary
                else -> colors.onSurface
            },
        )
    }
    val byHand = tablet.reason in setOf(InternetReason.ParentOn, InternetReason.ParentOff, InternetReason.ExtraTime)
    SideBySide(
        { button(if (tablet.online) R.string.net_turn_off else R.string.net_turn_on, if (tablet.online) TabletAction.Off else TabletAction.On, it) },
        { button(R.string.net_extend, TabletAction.Extend, it) },
    )
    if (byHand) button(R.string.net_auto, TabletAction.Auto, Modifier.fillMaxWidth())
    SideBySide(
        {
            SideButton(
                stringResource(R.string.net_morning, clock(tablet.onAt)), onMorning, it.heightIn(min = 48.dp), enabled = enabled,
                spoken = stringResource(R.string.net_for_tablet, stringResource(R.string.net_morning, clock(tablet.onAt)), name),
            )
        },
        {
            SideButton(
                stringResource(R.string.net_remove), onRemove, it.heightIn(min = 48.dp), enabled = enabled,
                spoken = stringResource(R.string.net_for_tablet, stringResource(R.string.net_remove), name),
            )
        },
    )
}

/** Two buttons side by side, or one above the other when large text needs the room. */
@Composable
private fun SideBySide(first: @Composable (Modifier) -> Unit, second: @Composable (Modifier) -> Unit) {
    if (isCramped()) {
        first(Modifier.fillMaxWidth())
        second(Modifier.fillMaxWidth())
    } else {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            first(Modifier.weight(1f))
            second(Modifier.weight(1f))
        }
    }
}

@Composable
private fun clock(time: LocalTime): String = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).format(time)

@Composable
private fun status(tablet: ManagedTablet): String {
    val until = tablet.until?.let { clock(it.atZone(ZoneId.systemDefault()).toLocalTime()) }
    if (until == null) {
        return stringResource(
            if (!tablet.online) R.string.net_off
            else if (tablet.reason == InternetReason.NoBedtime) R.string.net_on_no_bedtime
            else R.string.net_on,
        )
    }
    val words = when {
        !tablet.online && tablet.reason == InternetReason.ParentOff -> R.string.net_off_parent
        !tablet.online -> R.string.net_off_bedtime
        tablet.reason == InternetReason.ParentOn -> R.string.net_on_parent
        tablet.reason == InternetReason.ExtraTime -> R.string.net_on_extra
        else -> R.string.net_on_until
    }
    return stringResource(words, until)
}

@Composable
private fun seen(device: String, at: Instant?): String {
    if (at == null) return stringResource(R.string.net_never_seen, device)
    val minutes = Duration.between(at, Instant.now()).toMinutes().coerceAtLeast(0).toInt()
    return when {
        minutes < 1 -> stringResource(R.string.net_seen_now, device)
        minutes <= 24 * 60 -> pluralStringResource(R.plurals.net_seen_minutes, minutes, device, minutes)
        else -> stringResource(R.string.net_seen_long, device)
    }
}

@Composable
private fun Toggle(title: String, detail: String, on: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 52.dp).toggleable(on, enabled = enabled, role = Role.Switch, onValueChange = onChange),
        Arrangement.spacedBy(14.dp),
        Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleLarge.copy(fontSize = 16.sp, lineHeight = 21.sp))
            Text(detail, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Switch(on, onCheckedChange = null, enabled = enabled)
    }
}

@Composable
private fun Question(title: String, detail: String, onNo: () -> Unit, onYes: () -> Unit) {
    AlertDialog(
        onDismissRequest = onNo,
        title = { Text(title) },
        text = { Text(detail, style = MaterialTheme.typography.bodyLarge) },
        confirmButton = { TextButton(onYes) { Text(stringResource(R.string.net_remove)) } },
        dismissButton = { TextButton(onNo) { Text(stringResource(R.string.net_keep)) } },
    )
}

/** Typed, not dialled: it fits every screen and text size. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PickMorning(time: LocalTime, onCancel: () -> Unit, onPicked: (LocalTime) -> Unit) {
    val picker = rememberTimePickerState(time.hour, time.minute, DateFormat.is24HourFormat(LocalContext.current))
    TimePickerDialog(
        onDismissRequest = onCancel,
        title = { Text(stringResource(R.string.net_morning_title)) },
        confirmButton = {
            TextButton({ onPicked(LocalTime.of(picker.hour, picker.minute)) }, enabled = picker.isInputValid) {
                Text(stringResource(R.string.net_time_ok))
            }
        },
        dismissButton = { TextButton(onCancel) { Text(stringResource(R.string.net_cancel)) } },
    ) {
        TimeInput(picker)
    }
}

@Composable
private fun AddTablet(state: InternetState, new: NewTablet, internet: TabletInternet, model: TabletInternetViewModel, modifier: Modifier) {
    val kid = state.kids.find { it.id == new.kidId }
    val usual = kid?.let { stringResource(R.string.net_default_name, it.name) }.orEmpty()
    Column(modifier.fillMaxSize().imePadding()) {
        ScrollingPage(Modifier.weight(1f)) {
            PageHeader(stringResource(R.string.net_add), onBack = model::stopAdding)
            Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 24.dp), Arrangement.spacedBy(14.dp)) {
                state.note?.let { Notice(stringResource(it.text), isError = it.isError) }
                Heading(stringResource(R.string.net_step_tablet))
                Panel {
                    Text(stringResource(R.string.net_step_tablet_detail), style = MaterialTheme.typography.bodyLarge)
                    internet.filterAddress?.let { Address(it) }
                    Text(stringResource(R.string.net_step_also), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                Heading(stringResource(R.string.net_step_pick))
                Devices(usable(internet.devices, internet.tablets), new.device.takeIf { new.typed.isBlank() }) {
                    model.edit { copy(device = it, typed = "") }
                }
                SideButton(stringResource(R.string.net_look_again), model::look, Modifier.fillMaxWidth(), enabled = !state.busy)
                val bad = new.typed.isNotBlank() && new.client == null
                OutlinedTextField(
                    new.typed, { model.edit { copy(typed = it.take(17)) } }, Modifier.fillMaxWidth(),
                    label = { Text(stringResource(R.string.net_type_address)) },
                    isError = bad,
                    supportingText = if (bad) ({ Text(stringResource(R.string.net_bad_address)) }) else null,
                    singleLine = true,
                )
                Heading(stringResource(R.string.net_step_whose))
                KidPicker(state.kids, new.kidId) { model.edit { copy(kidId = it) } }
                OutlinedTextField(
                    new.name ?: usual, { model.edit { copy(name = it.take(30)) } }, Modifier.fillMaxWidth(),
                    label = { Text(stringResource(R.string.net_name)) },
                    singleLine = true,
                )
            }
        }
        Box(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainerLow), Alignment.Center) {
            Row(Modifier.widthIn(max = 640.dp).fillMaxWidth().padding(16.dp, 12.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                SideButton(stringResource(R.string.net_cancel), model::stopAdding, Modifier.weight(1f).heightIn(min = 56.dp))
                MainButton(
                    stringResource(R.string.net_add_save), { model.add(usual) }, Modifier.weight(1f),
                    enabled = new.client != null && new.kidId != null, busy = state.busy,
                )
            }
        }
    }
}

@Composable
private fun Address(address: String) {
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    Text(stringResource(R.string.net_address, address), style = MaterialTheme.typography.titleLarge.copy(fontSize = 16.sp, lineHeight = 21.sp))
    SideButton(
        stringResource(R.string.net_address_copy),
        { scope.launch { clipboard.setClipEntry(ClipData.newPlainText(address, address).toClipEntry()) } },
    )
}

@Composable
private fun Devices(devices: List<SeenDevice>, picked: String?, onPick: (String) -> Unit) {
    if (devices.isEmpty()) {
        Quiet(stringResource(R.string.net_no_devices))
        return
    }
    val colors = MaterialTheme.colorScheme
    val group = stringResource(R.string.net_step_pick)
    Column(Modifier.selectableGroup().semantics { contentDescription = group }, Arrangement.spacedBy(8.dp)) {
        devices.forEach { device ->
            val isOn = device.client == picked
            val ink = if (isOn) colors.onTertiary else colors.onSurface
            Column(
                Modifier.fillMaxWidth().heightIn(min = 62.dp)
                    .clip(MaterialTheme.shapes.medium)
                    .background(if (isOn) colors.tertiary else colors.surfaceContainerHighest)
                    .selectable(isOn, role = Role.RadioButton) { onPick(device.client) }
                    .padding(horizontal = 16.dp, vertical = 8.dp),
                Arrangement.Center,
                Alignment.CenterHorizontally,
            ) {
                Text(device.name, color = ink, style = MaterialTheme.typography.titleSmall)
                Text(seen(device.client, device.lastSeen), color = ink, style = MaterialTheme.typography.bodyMedium)
            }
        }
    }
}
