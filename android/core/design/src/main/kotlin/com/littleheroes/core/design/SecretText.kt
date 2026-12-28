package com.littleheroes.core.design

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.editableText
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString

/**
 * For a secure text field while its text is hidden. Compose draws dots but hands accessibility
 * services the typed characters; this hands them a dot for each instead. Typing and autofill use
 * other properties and work as before.
 */
fun Modifier.hideTypedText(state: TextFieldState): Modifier =
    semantics { editableText = AnnotatedString("\u2022".repeat(state.text.length)) }
