package com.littleheroes.feature.insights

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.Kid
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.ScrollingPage
import com.littleheroes.core.design.SideButton

/** A narrow window with large text, where things side by side would break words. */
@Composable
internal fun isCramped(): Boolean =
    LocalWindowInfo.current.containerDpSize.width / LocalDensity.current.fontScale < 280.dp

@Composable
internal fun InsightPage(title: String, onBack: () -> Unit, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    ScrollingPage(modifier) {
        PageHeader(title, onBack = onBack)
        Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 24.dp), Arrangement.spacedBy(14.dp), content = content)
    }
}

/** While there is nothing to show: a spinner, then an offer to try again. */
@Composable
internal fun NotReady(offline: Boolean, onRetry: () -> Unit) {
    if (offline) {
        Panel {
            Text(stringResource(R.string.insight_offline), style = MaterialTheme.typography.bodyLarge)
            SideButton(stringResource(R.string.insight_retry), onRetry)
        }
    } else {
        Box(Modifier.fillMaxWidth().padding(32.dp), Alignment.Center) { CircularProgressIndicator() }
    }
}

/** Radio buttons in a row, or in a column when large text needs the room. */
@Composable
internal fun <T> Picks(group: String, values: List<T>, picked: T, words: (T) -> String, onPick: (T) -> Unit) {
    val colors = MaterialTheme.colorScheme
    val columns = if (isCramped()) 1 else values.size.coerceAtMost(3)
    Column(Modifier.selectableGroup().semantics { contentDescription = group }, Arrangement.spacedBy(8.dp)) {
        values.chunked(columns).forEach { row ->
            Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(8.dp)) {
                row.forEach { value ->
                    val isOn = value == picked
                    Box(
                        Modifier.weight(1f).fillMaxHeight().heightIn(min = 48.dp)
                            .clip(MaterialTheme.shapes.medium)
                            .background(if (isOn) colors.tertiary else colors.surfaceContainerHighest)
                            .selectable(isOn, role = Role.RadioButton) { onPick(value) }
                            .padding(6.dp),
                        Alignment.Center,
                    ) {
                        Text(
                            words(value),
                            color = if (isOn) colors.onTertiary else colors.onSurface,
                            style = MaterialTheme.typography.titleSmall,
                            textAlign = TextAlign.Center,
                        )
                    }
                }
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

/** "All kids" or one of them. Nothing shows for a family with one kid. */
@Composable
internal fun KidPicks(kids: List<Kid>, picked: String?, onPick: (String?) -> Unit) {
    if (kids.size < 2) return
    val all = stringResource(R.string.insight_all_kids)
    Picks<String?>(
        stringResource(R.string.insight_kids), listOf<String?>(null) + kids.map { it.id }, picked,
        { id -> kids.find { it.id == id }?.name ?: all }, onPick,
    )
}
