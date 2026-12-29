package com.littleheroes.widget.window

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.littleheroes.widget.R

/** The counter only shows when it starts to matter. */
private const val COUNT_FROM = 40

@Composable
internal fun MessageWindow(model: MessageModel, onClose: () -> Unit, onOpenApp: () -> Unit, onFinished: (String) -> Unit) {
    val kid = model.kids.find { it.id == model.kidId }
    when (model.step) {
        Step.Loading -> LoadingWindow(onClose)
        Step.Finished -> {
            val words = if (kid == null) stringResource(R.string.widget_sent_all) else stringResource(R.string.widget_sent_one, kid.name)
            LaunchedEffect(Unit) { onFinished(words) }
        }
        Step.NoPin -> PlainWindow(stringResource(R.string.widget_no_pin_title), stringResource(R.string.widget_no_pin), onClose, onOpenApp)
        Step.NotAllowed, Step.Gone -> PlainWindow(stringResource(R.string.widget_not_allowed_title), stringResource(R.string.widget_not_allowed), onClose, onOpenApp)
        Step.NoConnection -> WindowFrame(
            stringResource(R.string.widget_offline_title), onClose,
            buttons = {
                CloseButton(onClose)
                DoButton(stringResource(R.string.widget_try_again), model::tryAgain)
            },
        ) { Text(stringResource(R.string.widget_no_connection), style = MaterialTheme.typography.bodyLarge) }
        Step.Ask -> {
            val send = if (kid == null) stringResource(R.string.widget_send_all) else stringResource(R.string.widget_send_one, kid.name)
            if (model.asksPin) PinForMessage(model, send) else Compose(model, send, onClose)
        }
    }
}

@Composable
private fun PinForMessage(model: MessageModel, send: String) = WindowFrame(
    stringResource(R.string.widget_message_pin_title), model::backToMessage, busy = model.busy,
    buttons = {
        CloseButton(model::backToMessage, enabled = !model.busy, text = stringResource(R.string.widget_back))
        DoButton(send, model::unlock, enabled = model.canUnlock, busy = model.busy)
    },
    side = { PinPad(model.pin.length, !model.busy, model::type, model::deleteLast, model::unlock) { model.trouble?.let { TroubleText(words(it)) } } },
) { Text(stringResource(R.string.widget_quote, model.text.trim()), style = MaterialTheme.typography.bodyLarge) }

@Composable
private fun Compose(model: MessageModel, send: String, onClose: () -> Unit) = WindowFrame(
    stringResource(R.string.widget_message_title), onClose, busy = model.busy,
    buttons = {
        CloseButton(onClose, enabled = !model.busy)
        DoButton(send, model::send, enabled = model.canSend, busy = model.busy)
    },
) {
    FlowRow(Modifier.selectableGroup(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp)) {
        KidChip(stringResource(R.string.widget_all_kids), model.kidId == null) { model.sendTo(null) }
        model.kids.forEach { kid -> KidChip(kid.name, model.kidId == kid.id) { model.sendTo(kid.id) } }
    }
    val label = stringResource(R.string.widget_message_label)
    val left = MAX_MESSAGE - model.text.length
    OutlinedTextField(
        value = model.text,
        onValueChange = model::write,
        modifier = Modifier.fillMaxWidth().semantics { contentDescription = label },
        enabled = !model.sending,
        textStyle = MaterialTheme.typography.bodyLarge,
        placeholder = { Text(stringResource(R.string.widget_message_placeholder)) },
        supportingText = if (left <= COUNT_FROM) {
            { Text(pluralStringResource(R.plurals.widget_message_left, left, left)) }
        } else {
            null
        },
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        minLines = 2,
        shape = MaterialTheme.shapes.medium,
        colors = OutlinedTextFieldDefaults.colors(
            focusedContainerColor = MaterialTheme.colorScheme.surfaceContainerLowest,
            unfocusedContainerColor = MaterialTheme.colorScheme.surfaceContainerLowest,
        ),
    )
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        stringArrayResource(R.array.widget_message_lines).forEach { line ->
            Button(
                onClick = { model.write(line) },
                modifier = Modifier.heightIn(min = 48.dp),
                enabled = !model.sending,
                shape = CircleShape,
                colors = ButtonDefaults.buttonColors(MaterialTheme.colorScheme.surfaceContainerHigh, MaterialTheme.colorScheme.onSurface),
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
            ) { Text(line, style = MaterialTheme.typography.titleSmall) }
        }
    }
    model.trouble?.let { TroubleText(words(it)) }
}

@Composable
internal fun KidChip(name: String, isPicked: Boolean, onPick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        Modifier.heightIn(min = 48.dp).clip(CircleShape).selectable(isPicked, role = Role.RadioButton, onClick = onPick),
        shape = CircleShape,
        color = if (isPicked) colors.primary else colors.surfaceContainerHighest,
        contentColor = if (isPicked) colors.onPrimary else colors.onSurface,
    ) {
        Box(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), Alignment.Center) {
            Text(name, style = MaterialTheme.typography.titleSmall)
        }
    }
}
