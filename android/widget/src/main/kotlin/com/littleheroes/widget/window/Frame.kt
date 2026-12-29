package com.littleheroes.widget.window

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.key.utf16CodePoint
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.design.readAloud
import com.littleheroes.widget.R

/**
 * A small window over the Home screen. A tap beside it closes it, but not while it is [busy].
 * [side] is the keypad: below the words, or beside them on a phone that lies on its side.
 */
@Composable
internal fun WindowFrame(
    title: String,
    onClose: () -> Unit,
    busy: Boolean = false,
    buttons: @Composable RowScope.() -> Unit,
    side: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val close by rememberUpdatedState { if (!busy) onClose() }
    BackHandler { close() }
    BoxWithConstraints(
        Modifier.fillMaxSize().pointerInput(Unit) { detectTapGestures { close() } }.safeDrawingPadding().imePadding().padding(12.dp),
        contentAlignment = if (isPhoneWindow()) Alignment.BottomCenter else Alignment.Center,
    ) {
        val beside = side != null && maxWidth >= 560.dp && maxHeight < 560.dp
        Surface(
            Modifier.widthIn(max = if (beside) 720.dp else 400.dp).fillMaxWidth()
                // A tap on the window itself is not a tap beside it.
                .pointerInput(Unit) { detectTapGestures { } }
                .semantics { paneTitle = title },
            shape = MaterialTheme.shapes.extraLarge,
            color = MaterialTheme.colorScheme.surfaceContainerLow,
        ) {
            Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                val words: @Composable (Modifier) -> Unit = { modifier ->
                    Column(modifier, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall)
                        content()
                    }
                }
                if (beside) {
                    Row(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()), Arrangement.spacedBy(24.dp), Alignment.CenterVertically) {
                        words(Modifier.weight(1f))
                        Box(Modifier.weight(1f)) { side() }
                    }
                } else {
                    Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        words(Modifier)
                        side?.invoke()
                    }
                }
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically, buttons)
            }
        }
    }
}

@Composable
internal fun RowScope.CloseButton(onClick: () -> Unit, enabled: Boolean = true, text: String = stringResource(R.string.widget_window_close)) = Pill(
    text, onClick, Modifier.weight(1f), enabled = enabled,
    color = MaterialTheme.colorScheme.surfaceContainerHighest, ink = MaterialTheme.colorScheme.onSurface,
)

@Composable
internal fun RowScope.DoButton(
    text: String,
    onClick: () -> Unit,
    enabled: Boolean = true,
    busy: Boolean = false,
    color: Color = MaterialTheme.colorScheme.primary,
    ink: Color = MaterialTheme.colorScheme.onPrimary,
) = Pill(text, onClick, Modifier.weight(1.4f), enabled, busy, color, ink)

@Composable
private fun Pill(text: String, onClick: () -> Unit, modifier: Modifier, enabled: Boolean = true, busy: Boolean = false, color: Color, ink: Color) {
    val working = stringResource(R.string.widget_window_working)
    Button(
        onClick = onClick,
        modifier = modifier.heightIn(min = 50.dp),
        enabled = enabled && !busy,
        shape = CircleShape,
        colors = ButtonDefaults.buttonColors(color, ink, color.copy(alpha = 0.4f), ink.copy(alpha = 0.8f)),
        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
    ) {
        if (busy) {
            CircularProgressIndicator(Modifier.size(22.dp).semantics { contentDescription = working }, color = ink, strokeWidth = 3.dp)
        } else {
            Text(text, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
        }
    }
}

/** What a problem means for the parent, read aloud when it comes. */
@Composable
internal fun TroubleText(text: String) = Text(
    text, Modifier.fillMaxWidth().readAloud(text),
    color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center,
)

/** Also takes the digits of a keyboard. The digits themselves are never said aloud or shown. */
@Composable
internal fun PinPad(count: Int, enabled: Boolean, onDigit: (Char) -> Unit, onDelete: () -> Unit, onEnter: () -> Unit, trouble: @Composable () -> Unit) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    fun onKey(event: KeyEvent): Boolean {
        if (event.type != KeyEventType.KeyDown) return false
        val typed = event.utf16CodePoint.toChar()
        when {
            typed in '0'..'9' -> onDigit(typed)
            event.key == Key.Backspace -> onDelete()
            event.key == Key.Enter || event.key == Key.NumPadEnter -> onEnter()
            else -> return false
        }
        return true
    }
    Column(
        Modifier.fillMaxWidth().onKeyEvent(::onKey).focusRequester(focus).focusable(),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Dots(count)
        trouble()
        listOf("123", "456", "789").forEach { row -> Keys { row.forEach { DigitKey(it, enabled, onDigit) } } }
        Keys {
            Box(Modifier.weight(1f))
            DigitKey('0', enabled, onDigit)
            TextButton(
                onDelete, Modifier.weight(1f).heightIn(min = 52.dp), enabled = enabled && count > 0,
                colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurface),
            ) {
                Icon(painterResource(R.drawable.widget_backspace), stringResource(R.string.widget_pin_delete), Modifier.size(24.dp))
            }
        }
    }
}

@Composable
private fun Dots(count: Int) {
    val spoken = pluralStringResource(R.plurals.widget_pin_digits, count, count)
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.padding(vertical = 6.dp).clearAndSetSemantics {
            contentDescription = spoken
            liveRegion = LiveRegionMode.Polite
        },
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        repeat(maxOf(count, MIN_PIN)) { index ->
            Box(Modifier.size(16.dp).then(if (index < count) Modifier.background(colors.primary, CircleShape) else Modifier.border(2.dp, colors.outline, CircleShape)))
        }
    }
}

@Composable
private fun Keys(content: @Composable RowScope.() -> Unit) = Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically, content)

@Composable
private fun RowScope.DigitKey(digit: Char, enabled: Boolean, onDigit: (Char) -> Unit) {
    val colors = MaterialTheme.colorScheme
    Button(
        onClick = { onDigit(digit) },
        modifier = Modifier.weight(1f).heightIn(min = 52.dp),
        enabled = enabled,
        shape = CircleShape,
        colors = ButtonDefaults.buttonColors(colors.surfaceContainerHighest, colors.onSurface),
        contentPadding = PaddingValues(4.dp),
    ) { Text(digit.toString(), style = MaterialTheme.typography.titleLarge) }
}
