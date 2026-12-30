package com.littleheroes.feature.security

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.provider.Settings
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimeInput
import androidx.compose.material3.TimePicker
import androidx.compose.material3.TimePickerDefaults
import androidx.compose.material3.TimePickerDialog
import androidx.compose.material3.TimePickerDialogDefaults
import androidx.compose.material3.TimePickerDisplayMode
import androidx.compose.material3.TimePickerLayoutType
import androidx.compose.material3.isInputValid
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.littleheroes.core.data.Bedtime
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.Panel
import java.time.LocalTime

private enum class Edge { Start, End }

@Composable
internal fun BedtimePage(model: BedtimeViewModel, alertsOn: () -> Boolean?, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val state by model.state.collectAsStateWithLifecycle()
    val bedtime = state.shown
    var picking by rememberSaveable { mutableStateOf<Edge?>(null) }

    NotedPage(
        note = state.note,
        onCloseNote = model::closeNote,
        modifier = modifier,
        header = { PageHeader(stringResource(R.string.security_alerts), onBack = onBack) },
    ) {
        RequestAlerts(alertsOn)
        Panel {
            when {
                bedtime != null -> Hours(bedtime, ready = state.saving == null, model::setEnabled) { picking = it }
                state.saved is Load.Offline -> NotLoaded(stringResource(R.string.security_bedtime_offline), model::retry)
                else -> Loading()
            }
        }
        if (bedtime != null) WhatItDoes(bedtime)
    }

    val edge = picking
    if (edge != null && bedtime != null) {
        PickTime(edge, if (edge == Edge.Start) bedtime.start else bedtime.end, onCancel = { picking = null }) {
            picking = null
            if (edge == Edge.Start) model.setStart(it) else model.setEnd(it)
        }
    }
}

/** Android decides whether alerts show, so the switch opens Android's page for this app. */
@Composable
private fun RequestAlerts(alertsOn: () -> Boolean?) {
    val context = LocalContext.current
    var on by remember { mutableStateOf(alertsOn()) }
    LifecycleResumeEffect(Unit) {
        on = alertsOn()
        onPauseOrDispose {}
    }
    val isOn = on ?: return
    Panel {
        ItemRow(
            R.drawable.security_bell,
            stringResource(R.string.security_requests),
            stringResource(if (isOn) R.string.security_requests_detail else R.string.security_requests_off),
            Modifier.toggleable(isOn, role = Role.Switch) { openAlertSettings(context) },
            pressable = true,
        ) { Switch(isOn, onCheckedChange = null) }
    }
}

/** Null while this version of the app can't send alerts at all. */
internal fun requestAlertsOn(context: Context): Boolean? {
    val asks = context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_PERMISSIONS)
        .requestedPermissions.orEmpty()
    // Named by its text: Android 12 has no such permission.
    if (NOTIFICATIONS !in asks) return null
    return context.getSystemService(NotificationManager::class.java).areNotificationsEnabled()
}

private const val NOTIFICATIONS = "android.permission.POST_NOTIFICATIONS"

private fun openAlertSettings(context: Context) = context.startActivity(
    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName),
)

@Composable
private fun Hours(bedtime: Bedtime, ready: Boolean, onEnabled: (Boolean) -> Unit, onPick: (Edge) -> Unit) {
    ItemRow(
        R.drawable.security_moon,
        stringResource(R.string.security_bedtime),
        stringResource(R.string.security_bedtime_detail),
        Modifier.toggleable(bedtime.enabled, enabled = ready, role = Role.Switch, onValueChange = onEnabled),
        pressable = true,
    ) { Switch(bedtime.enabled, onCheckedChange = null, enabled = ready) }
    if (!bedtime.enabled) return

    val clock = phoneClock()
    DayPicture(bedtime, clock)
    BoxWithConstraints {
        val starts = @Composable { modifier: Modifier -> TimeTile(stringResource(R.string.security_starts), clock.full(bedtime.start), ready, modifier) { onPick(Edge.Start) } }
        val ends = @Composable { modifier: Modifier -> TimeTile(stringResource(R.string.security_ends), clock.full(bedtime.end), ready, modifier) { onPick(Edge.End) } }
        // In large text a time breaks inside its "PM" when the two share a line.
        if (maxWidth / LocalDensity.current.fontScale < 230.dp) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                starts(Modifier.fillMaxWidth())
                ends(Modifier.fillMaxWidth())
            }
        } else {
            Row(Modifier.height(IntrinsicSize.Max), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                starts(Modifier.weight(1f).fillMaxHeight())
                ends(Modifier.weight(1f).fillMaxHeight())
            }
        }
    }
}

@Composable
private fun TimeTile(label: String, time: String, enabled: Boolean, modifier: Modifier, onClick: () -> Unit) {
    Surface(
        onClick = onClick,
        modifier = modifier.heightIn(min = 76.dp),
        enabled = enabled,
        shape = MaterialTheme.shapes.medium,
        color = MaterialTheme.colorScheme.surfaceContainerHigh,
    ) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), Arrangement.spacedBy(2.dp, Alignment.CenterVertically)) {
            Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(time, style = MaterialTheme.typography.titleLarge)
        }
    }
}

@Composable
private fun WhatItDoes(bedtime: Bedtime) {
    val clock = phoneClock()
    val start = clock.short(bedtime.start)
    val end = clock.short(bedtime.end)
    LeadText(
        stringResource(R.string.security_tablets_lead),
        if (bedtime.enabled) stringResource(R.string.security_tablets, start, end) else stringResource(R.string.security_tablets_off),
    )
    LeadText(
        stringResource(R.string.security_your_phone_lead),
        if (bedtime.enabled) stringResource(R.string.security_your_phone, end) else stringResource(R.string.security_your_phone_off),
    )
}

@Composable
private fun LeadText(lead: String, text: String) = Text(
    buildAnnotatedString {
        withStyle(SpanStyle(color = MaterialTheme.colorScheme.onSurface, fontWeight = FontWeight.Bold)) { append(lead) }
        append(" ")
        append(text)
    },
    Modifier.padding(horizontal = 4.dp),
    style = MaterialTheme.typography.bodyLarge.copy(fontSize = 15.sp),
    color = MaterialTheme.colorScheme.onSurfaceVariant,
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PickTime(edge: Edge, time: LocalTime, onCancel: () -> Unit, onPicked: (LocalTime) -> Unit) {
    val picker = rememberTimePickerState(time.hour, time.minute, phoneClock().is24Hour)
    val height = LocalWindowInfo.current.containerDpSize.height
    val clockFits = height >= TimePickerDialogDefaults.MinHeightForTimePicker
    // Side by side, the dialog stretches to the full height of a tablet.
    val layout = if (height >= 600.dp) TimePickerLayoutType.Vertical else TimePickerDefaults.layoutType()
    var typing by rememberSaveable { mutableStateOf(false) }
    val mode = if (clockFits && !typing) TimePickerDisplayMode.Picker else TimePickerDisplayMode.Input
    TimePickerDialog(
        onDismissRequest = onCancel,
        title = { Text(stringResource(if (edge == Edge.Start) R.string.security_starts_title else R.string.security_ends_title)) },
        confirmButton = {
            TextButton({ onPicked(LocalTime.of(picker.hour, picker.minute)) }, enabled = picker.isInputValid) {
                Text(stringResource(R.string.security_save))
            }
        },
        dismissButton = { TextButton(onCancel) { Text(stringResource(R.string.security_cancel)) } },
        modeToggleButton = if (clockFits) {
            { TimePickerDialogDefaults.DisplayModeToggle(onDisplayModeChange = { typing = !typing }, displayMode = mode) }
        } else {
            null
        },
    ) {
        if (mode == TimePickerDisplayMode.Picker) TimePicker(picker, layoutType = layout) else TimeInput(picker)
    }
}
