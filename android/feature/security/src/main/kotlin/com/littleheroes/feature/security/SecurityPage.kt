package com.littleheroes.feature.security

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.littleheroes.core.data.Bedtime
import com.littleheroes.core.data.FamilyDevice
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.SideButton
import java.time.Instant

@Composable
internal fun SecurityPage(
    model: SecurityViewModel,
    now: () -> Instant,
    onPin: () -> Unit,
    onPair: () -> Unit,
    onBedtime: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val state by model.state.collectAsStateWithLifecycle()
    NotedPage(
        note = state.note,
        onCloseNote = model::closeNote,
        modifier = modifier,
        header = { PageHeader(stringResource(R.string.security_title), detail = stringResource(R.string.security_detail)) },
    ) {
        Panel {
            FingerprintRow(state, model)
            Divider()
            PinRow(state.pinIsSet, onPin)
            Divider()
            ItemRow(
                R.drawable.security_bell,
                stringResource(R.string.security_alerts),
                bedtimeWords(state.bedtime.value),
                Modifier.clickable(role = Role.Button, onClick = onBedtime),
                pressable = true,
            ) {
                Icon(painterResource(R.drawable.security_next), null, Modifier.size(20.dp), MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        SectionTitle(stringResource(R.string.security_devices))
        SmallPrint(stringResource(R.string.security_devices_detail), Modifier.padding(horizontal = 4.dp))
        Panel {
            when (val devices = state.devices) {
                Load.Loading -> Loading()
                Load.Offline -> NotLoaded(stringResource(R.string.security_devices_offline), model::retryDevices)
                is Load.Ready -> {
                    if (devices.value.isEmpty()) Text(stringResource(R.string.security_devices_empty))
                    devices.value.sortedByDescending { it.isThisDevice }.forEachIndexed { index, device ->
                        if (index > 0) Divider()
                        DeviceRow(device, now(), leaving = device.uid in state.leaving) { model.ask(Question.LogOut(device)) }
                    }
                }
            }
        }
        SideButton(
            stringResource(R.string.security_pair),
            onPair,
            Modifier.fillMaxWidth().heightIn(min = 54.dp),
            icon = R.drawable.security_plus,
        )
        SmallPrint(stringResource(R.string.security_pair_detail), Modifier.padding(horizontal = 4.dp))
        OtherPasskeys(state, model)
    }
    state.asking?.let { AreYouSure(it, model::answerYes, model::answerNo) }
}

@Composable
private fun FingerprintRow(state: SecurityState, model: SecurityViewModel) {
    val context = LocalContext.current
    val title = stringResource(R.string.security_fingerprint)
    if (state.passkeys is Load.Offline) {
        ItemRow(R.drawable.security_fingerprint, title, stringResource(R.string.security_fingerprint_unknown)) {
            SideButton(
                stringResource(R.string.security_try_again),
                model::loadPasskeys,
                spoken = stringResource(R.string.security_fingerprint_retry),
            )
        }
        return
    }
    val ready = state.passkeys is Load.Ready && !state.fingerprintBusy
    ItemRow(
        R.drawable.security_fingerprint,
        title,
        stringResource(R.string.security_fingerprint_detail),
        Modifier.toggleable(state.fingerprintOn, enabled = ready, role = Role.Switch) { on ->
            if (on) model.turnFingerprintOn(context) else model.askFingerprintOff()
        },
        pressable = true,
    ) {
        if (state.fingerprintBusy) CircularProgressIndicator(Modifier.size(24.dp))
        Switch(state.fingerprintOn, onCheckedChange = null, enabled = ready)
    }
}

@Composable
private fun PinRow(isSet: Boolean, onPin: () -> Unit) {
    val detail = if (isSet) R.string.security_pin_detail else R.string.security_pin_missing
    ItemRow(R.drawable.security_pin, stringResource(R.string.security_pin), stringResource(detail)) {
        SideButton(
            stringResource(if (isSet) R.string.security_pin_change else R.string.security_pin_set),
            onPin,
            spoken = stringResource(if (isSet) R.string.security_pin_change_named else R.string.security_pin_set_named),
        )
    }
}

@Composable
private fun bedtimeWords(bedtime: Bedtime?): String {
    val clock = phoneClock()
    return when {
        bedtime == null -> stringResource(R.string.security_bedtime_unknown)
        bedtime.enabled -> stringResource(R.string.security_bedtime_hours, clock.short(bedtime.start), clock.short(bedtime.end))
        else -> stringResource(R.string.security_bedtime_off)
    }
}

@Composable
private fun DeviceRow(device: FamilyDevice, now: Instant, leaving: Boolean, onLogOut: () -> Unit) {
    val name = nameOf(device)
    val icon = if (device.isParent) R.drawable.security_phone else R.drawable.security_tablet
    if (device.isThisDevice) {
        ItemRow(icon, name, stringResource(R.string.security_this_device))
        return
    }
    val user = stringResource(if (device.isParent) R.string.security_used_by_parent else R.string.security_used_by_kid)
    val ago = device.lastSeenAt?.let { timeAgo(it, now) }
    val detail = when {
        device.lastSeenAt == null -> user
        ago == null -> stringResource(R.string.security_seen_now, user)
        else -> stringResource(R.string.security_seen, user, ago)
    }
    ItemRow(icon, name, detail) {
        if (leaving) {
            CircularProgressIndicator(Modifier.size(24.dp))
        } else {
            SideButton(
                stringResource(R.string.security_log_out),
                onLogOut,
                spoken = stringResource(R.string.security_log_out_named, name),
                color = MaterialTheme.colorScheme.error,
            )
        }
    }
}

@Composable
private fun nameOf(device: FamilyDevice) = device.label.ifBlank { stringResource(R.string.security_device_unnamed) }

@Composable
private fun OtherPasskeys(state: SecurityState, model: SecurityViewModel) {
    if (state.otherPasskeys.isEmpty()) return
    val context = LocalContext.current
    SectionTitle(stringResource(R.string.security_passkeys))
    SmallPrint(stringResource(R.string.security_passkeys_detail), Modifier.padding(horizontal = 4.dp))
    Panel {
        state.otherPasskeys.forEachIndexed { index, passkey ->
            if (index > 0) Divider()
            val added = passkey.createdAt?.let { stringResource(R.string.security_passkey_added, shortDate(context, it)) }
            ItemRow(R.drawable.security_fingerprint, passkey.label, added) {
                SideButton(
                    stringResource(R.string.security_remove),
                    { model.ask(Question.RemovePasskey(passkey)) },
                    spoken = stringResource(R.string.security_remove_named, passkey.label),
                    enabled = passkey.id !in state.leaving,
                    color = MaterialTheme.colorScheme.error,
                )
            }
        }
    }
}

@Composable
private fun AreYouSure(question: Question, onYes: () -> Unit, onNo: () -> Unit) {
    val title: String
    val text: Int
    val yes: Int
    when (question) {
        is Question.LogOut -> {
            title = stringResource(R.string.security_log_out_title, nameOf(question.device))
            text = if (question.device.isParent) R.string.security_log_out_parent else R.string.security_log_out_kid
            yes = R.string.security_log_out
        }
        is Question.RemovePasskey -> {
            title = stringResource(R.string.security_remove_title, question.passkey.label)
            text = R.string.security_remove_text
            yes = R.string.security_remove
        }
        Question.FingerprintOff -> {
            title = stringResource(R.string.security_fingerprint_off_title)
            text = R.string.security_fingerprint_off_text
            yes = R.string.security_fingerprint_off
        }
    }
    AlertDialog(
        onDismissRequest = onNo,
        title = { Text(title) },
        text = { Text(stringResource(text), style = MaterialTheme.typography.bodyLarge) },
        confirmButton = {
            TextButton(onYes, colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)) {
                Text(stringResource(yes))
            }
        },
        dismissButton = { TextButton(onNo) { Text(stringResource(R.string.security_cancel)) } },
    )
}

@Composable
private fun SectionTitle(text: String) = Text(
    text,
    Modifier.padding(start = 4.dp, top = 6.dp).semantics { heading() },
    style = MaterialTheme.typography.titleLarge.copy(fontSize = 18.sp),
)

@Composable
internal fun SmallPrint(text: String, modifier: Modifier = Modifier) = Text(
    text,
    modifier,
    style = MaterialTheme.typography.bodyMedium,
    color = MaterialTheme.colorScheme.onSurfaceVariant,
)
