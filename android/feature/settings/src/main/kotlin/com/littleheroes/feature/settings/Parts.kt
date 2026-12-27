package com.littleheroes.feature.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.ScrollingPage
import com.littleheroes.core.design.SideButton
import com.littleheroes.core.design.readAloud

/** The headline font at the size of a row. The theme's own small titles use the body font. */
internal val RowTitle: TextStyle
    @Composable get() = MaterialTheme.typography.titleLarge.copy(fontSize = 16.sp, lineHeight = 21.sp)

@Composable
internal fun SettingsPage(title: String, onBack: () -> Unit, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    ScrollingPage(modifier.imePadding()) {
        PageHeader(title, onBack = onBack)
        Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 24.dp), Arrangement.spacedBy(14.dp), content = content)
    }
}

/** A quiet explanation beside the page's boxes. */
@Composable
internal fun Hint(text: String, modifier: Modifier = Modifier) = Text(
    text,
    modifier.padding(horizontal = 4.dp),
    style = MaterialTheme.typography.bodyMedium,
    color = MaterialTheme.colorScheme.onSurfaceVariant,
)

@Composable
internal fun Divider() = HorizontalDivider(color = MaterialTheme.colorScheme.surfaceContainerHighest)

/** What just happened, right where it happened. TalkBack reads it too. */
@Composable
internal fun Message(note: Note, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    Surface(
        modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.medium,
        color = if (note.isError) colors.errorContainer else colors.primary.copy(alpha = 0.18f).compositeOver(colors.surface),
        contentColor = if (note.isError) colors.onErrorContainer else colors.onSurface,
    ) {
        val words = note.words()
        Text(words, Modifier.padding(horizontal = 14.dp, vertical = 10.dp).readAloud(words), style = MaterialTheme.typography.bodyMedium)
    }
}

/** While [load] has nothing to show: a spinner, then an offer to try again. */
@Composable
internal fun NotReady(load: Load<*>, onRetry: () -> Unit) {
    if (load is Load.Offline) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(stringResource(R.string.settings_offline), style = MaterialTheme.typography.bodyLarge)
            SideButton(stringResource(R.string.settings_try_again), onRetry)
        }
    } else {
        val words = stringResource(R.string.settings_loading)
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            CircularProgressIndicator(Modifier.padding(8.dp).size(32.dp).semantics { contentDescription = words })
        }
    }
}

/** The first letter of a kid's name. The name always stands next to it, so TalkBack skips this. */
@Composable
internal fun KidLetter(name: String, index: Int, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    val back = listOf(colors.secondary, colors.tertiary, colors.primary)[index % 3]
    val letter = name.trim().let { if (it.isEmpty()) "" else String(Character.toChars(it.codePointAt(0))).uppercase() }
    // A picture as much as a word, so it doesn't grow with the text size and stays inside its circle.
    val size = with(LocalDensity.current) { 20.dp.toSp() }
    Box(modifier.size(44.dp).clip(CircleShape).background(back), contentAlignment = Alignment.Center) {
        Text(letter, Modifier.clearAndSetSemantics {}, color = colors.surface, style = MaterialTheme.typography.titleLarge.copy(fontSize = size, lineHeight = size))
    }
}
