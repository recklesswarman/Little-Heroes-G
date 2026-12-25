package com.littleheroes.feature.security

import android.view.WindowManager
import androidx.activity.compose.LocalActivity
import androidx.annotation.DrawableRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.ScrollingPage

internal val RowTitle: TextStyle
    @Composable get() = MaterialTheme.typography.titleLarge.copy(fontSize = 16.sp, lineHeight = 22.sp)

/** A picture, a name, a detail, and what the parent can do with it. */
@Composable
internal fun ItemRow(
    @DrawableRes icon: Int,
    title: String,
    detail: String?,
    modifier: Modifier = Modifier,
    /** True when [modifier] makes the whole row one button or switch. */
    pressable: Boolean = false,
    end: @Composable RowScope.() -> Unit = {},
) {
    Row(
        modifier.fillMaxWidth().heightIn(min = 48.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(painterResource(icon), null, Modifier.size(24.dp), tint = MaterialTheme.colorScheme.tertiary)
        // Read as one item by TalkBack. A pressable row already is, and must keep its words.
        Column(Modifier.weight(1f).then(if (pressable) Modifier else Modifier.semantics(mergeDescendants = true) {}), Arrangement.spacedBy(2.dp)) {
            Text(title, style = RowTitle)
            if (detail != null) {
                Text(detail, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        end()
    }
}

@Composable
internal fun Divider() = HorizontalDivider(color = MaterialTheme.colorScheme.surfaceContainerHighest)

/** The quiet grey button. [spoken] names the item for TalkBack, since "Remove" alone doesn't say what. */
@Composable
internal fun GreyButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    spoken: String = text,
    enabled: Boolean = true,
    color: Color = MaterialTheme.colorScheme.onSurface,
    @DrawableRes icon: Int? = null,
) {
    FilledTonalButton(
        onClick = onClick,
        modifier = modifier.heightIn(min = 48.dp).semantics { contentDescription = spoken },
        enabled = enabled,
        shape = MaterialTheme.shapes.small,
        colors = ButtonDefaults.filledTonalButtonColors(
            containerColor = MaterialTheme.colorScheme.surfaceContainerHighest,
            contentColor = color,
        ),
        contentPadding = ButtonDefaults.TextButtonContentPadding,
    ) {
        if (icon != null) Icon(painterResource(icon), null, Modifier.padding(end = 6.dp).size(22.dp))
        Text(text, style = MaterialTheme.typography.titleSmall)
    }
}

@Composable
internal fun Loading(modifier: Modifier = Modifier) {
    val words = stringResource(R.string.security_loading)
    Column(modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        CircularProgressIndicator(Modifier.padding(8.dp).size(32.dp).semantics { contentDescription = words })
    }
}

/** A list or setting that hasn't arrived. */
@Composable
internal fun NotLoaded(text: String, onRetry: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(text, style = MaterialTheme.typography.bodyLarge)
        GreyButton(stringResource(R.string.security_try_again), onRetry)
    }
}

/** A scrolling page whose [note] stays in view at the bottom until it is closed. */
@Composable
internal fun NotedPage(
    note: Note?,
    onCloseNote: () -> Unit,
    modifier: Modifier = Modifier,
    header: @Composable () -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        ScrollingPage(Modifier.weight(1f)) {
            header()
            Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 20.dp), Arrangement.spacedBy(14.dp), content = content)
        }
        if (note != null) {
            Notice(note.words(), Modifier.widthIn(max = 640.dp).padding(16.dp), isError = note.isError) {
                TextButton(onCloseNote, colors = ButtonDefaults.textButtonColors(contentColor = LocalContentColor.current)) {
                    Text(stringResource(R.string.security_close))
                }
            }
        }
    }
}

/** No screenshots, recordings or recent-apps picture while this is on screen. */
@Composable
internal fun KeepOffScreenshots() {
    val window = LocalActivity.current?.window ?: return
    DisposableEffect(window) {
        val alreadyOn = window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        onDispose { if (!alreadyOn) window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE) }
    }
}
