package com.littleheroes.feature.rewards

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource

/**
 * A text field that keeps its own text while the parent types. The trip through the view model
 * takes a moment, and a fast keyboard would lose letters waiting for it.
 */
@Composable
internal fun TypedField(
    value: String,
    onValue: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    problem: String? = null,
    example: String? = null,
    clearLabel: String? = null,
    singleLine: Boolean = true,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
) {
    var text by remember { mutableStateOf(value) }
    var isTyping by remember { mutableStateOf(false) }
    LaunchedEffect(value, isTyping) { if (!isTyping) text = value }

    fun change(next: String) {
        text = next
        onValue(next)
    }
    OutlinedTextField(
        value = text,
        onValueChange = ::change,
        modifier = modifier.fillMaxWidth().onFocusChanged { isTyping = it.isFocused },
        label = { Text(label) },
        placeholder = example?.let { { Text(it) } },
        trailingIcon = if (clearLabel != null && text.isNotEmpty()) {
            { IconButton({ change("") }) { Icon(painterResource(R.drawable.rewards_close), clearLabel) } }
        } else {
            null
        },
        isError = problem != null,
        supportingText = problem?.let { { Text(it) } },
        keyboardOptions = keyboardOptions,
        keyboardActions = keyboardActions,
        singleLine = singleLine,
        shape = MaterialTheme.shapes.medium,
    )
}
