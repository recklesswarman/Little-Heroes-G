package com.littleheroes.feature.security

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.KeyboardActionHandler
import androidx.compose.foundation.text.input.TextFieldBuffer
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.TextObfuscationMode
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedSecureTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.hideTypedText

@Composable
internal fun PinPage(model: PinViewModel, state: PinState, onBack: () -> Unit, modifier: Modifier = Modifier) {
    KeepOffScreenshots()
    NotedPage(
        note = state.note,
        onCloseNote = model::closeNote,
        modifier = modifier.imePadding(),
        header = { PageHeader(stringResource(R.string.security_pin_page), onBack = onBack) },
    ) {
        Text(stringResource(R.string.security_pin_explain), style = MaterialTheme.typography.bodyLarge)
        PinField(model.first, R.string.security_pin_first, state.firstProblem, !state.saving, ImeAction.Next)
        PinField(model.second, R.string.security_pin_second, state.secondProblem, !state.saving, ImeAction.Done) { model.save() }
        MainButton(stringResource(R.string.security_pin_save), model::save, Modifier.fillMaxWidth(), busy = state.saving)
    }
}

@Composable
private fun PinField(
    text: TextFieldState,
    @StringRes label: Int,
    @StringRes problem: Int?,
    enabled: Boolean,
    imeAction: ImeAction,
    onDone: KeyboardActionHandler? = null,
) {
    OutlinedSecureTextField(
        state = text,
        modifier = Modifier.fillMaxWidth().hideTypedText(text),
        enabled = enabled,
        label = { Text(stringResource(label)) },
        supportingText = problem?.let { { Text(stringResource(it)) } },
        isError = problem != null,
        inputTransformation = PinDigits,
        // Not even the last digit shows for a moment: kids look over shoulders.
        textObfuscationMode = TextObfuscationMode.Hidden,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword, imeAction = imeAction),
        onKeyboardAction = onDone,
    )
}

private object PinDigits : InputTransformation {
    override fun TextFieldBuffer.transformInput() {
        val text = asCharSequence()
        if (text.length > 8 || text.any { it !in '0'..'9' }) revertAllChanges()
    }
}
