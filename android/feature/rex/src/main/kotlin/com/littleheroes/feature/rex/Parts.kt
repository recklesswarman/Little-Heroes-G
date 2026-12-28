package com.littleheroes.feature.rex

import androidx.annotation.DrawableRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** The headline font at the size of a row. */
internal val RowTitle: TextStyle
    @Composable get() = MaterialTheme.typography.titleLarge.copy(fontSize = 16.sp, lineHeight = 21.sp)

@Composable
internal fun Heading(text: String) = Text(
    text,
    Modifier.padding(start = 4.dp, end = 4.dp, top = 6.dp).semantics { heading() },
    style = MaterialTheme.typography.titleLarge.copy(fontSize = 18.sp, lineHeight = 24.sp),
)

@Composable
internal fun Hint(text: String, modifier: Modifier = Modifier) = Text(
    text,
    modifier.padding(horizontal = 4.dp),
    style = MaterialTheme.typography.bodyMedium,
    color = MaterialTheme.colorScheme.onSurfaceVariant,
)

@Composable
internal fun Line() = HorizontalDivider(color = MaterialTheme.colorScheme.surfaceContainerHighest)

@Composable
internal fun Rows(content: @Composable ColumnScope.() -> Unit) {
    Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 2.dp), content = content)
    }
}

@Composable
internal fun OpenRow(@DrawableRes icon: Int, title: String, detail: String, onClick: () -> Unit) =
    RowParts(icon, title, detail, Modifier.clickable(role = Role.Button, onClick = onClick)) {
        Icon(painterResource(R.drawable.rex_next), null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }

@Composable
internal fun SwitchRow(@DrawableRes icon: Int, title: String, detail: String, isOn: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) =
    RowParts(icon, title, detail, Modifier.toggleable(isOn, enabled = enabled, role = Role.Switch, onValueChange = onChange)) { Switch(isOn, onCheckedChange = null) }

@Composable
private fun RowParts(@DrawableRes icon: Int, title: String, detail: String, modifier: Modifier, end: @Composable RowScope.() -> Unit) {
    Row(
        modifier.fillMaxWidth().heightIn(min = 56.dp).padding(vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(painterResource(icon), null, Modifier.size(24.dp), tint = MaterialTheme.colorScheme.tertiary)
        Column(Modifier.weight(1f)) {
            Text(title, style = RowTitle)
            Text(detail, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        end()
    }
}

/** One of a few, in fewer columns when large text needs the room. */
@Composable
internal fun <T> Choices(
    label: String,
    values: List<T>,
    picked: T,
    words: (T) -> String,
    columns: Int = 4,
    detail: ((T) -> String)? = null,
    enabled: Boolean = true,
    onPick: (T) -> Unit,
) {
    val room = LocalWindowInfo.current.containerDpSize.width / LocalDensity.current.fontScale
    val perRow = if (room < 320.dp) minOf(columns, 2) else columns
    Column(Modifier.selectableGroup().semantics { contentDescription = label }, Arrangement.spacedBy(8.dp)) {
        values.chunked(perRow).forEach { row ->
            Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(8.dp)) {
                row.forEach { value ->
                    val isOn = value == picked
                    Pick(isOn, MaterialTheme.shapes.medium, Modifier.weight(1f).fillMaxHeight().selectable(isOn, enabled = enabled, role = Role.RadioButton) { if (!isOn) onPick(value) }) {
                        Column(Modifier.padding(horizontal = 4.dp, vertical = 8.dp), Arrangement.Center, Alignment.CenterHorizontally) {
                            Text(words(value), style = RowTitle.copy(fontSize = 15.sp), textAlign = TextAlign.Center)
                            if (detail != null) Text(detail(value), style = MaterialTheme.typography.bodySmall, textAlign = TextAlign.Center)
                        }
                    }
                }
                repeat(perRow - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

/** Any number of these. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun <T> Chips(label: String, values: List<T>, picked: Set<T>, words: (T) -> String, enabled: Boolean, onToggle: (T) -> Unit) = FlowRow(
    Modifier.fillMaxWidth().semantics { contentDescription = label },
    horizontalArrangement = Arrangement.spacedBy(8.dp),
    verticalArrangement = Arrangement.spacedBy(8.dp),
) {
    values.forEach { value ->
        val isOn = value in picked
        Pick(isOn, CircleShape, Modifier.toggleable(isOn, enabled = enabled, role = Role.Checkbox) { onToggle(value) }) {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.Center) { Text(words(value), style = RowTitle.copy(fontSize = 15.sp)) }
        }
    }
}

@Composable
private fun Pick(isOn: Boolean, shape: Shape, modifier: Modifier, content: @Composable () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        modifier.heightIn(min = 48.dp),
        shape = shape,
        color = if (isOn) colors.tertiary else colors.surfaceContainerHighest,
        contentColor = if (isOn) colors.onTertiary else colors.onSurface,
        border = BorderStroke(2.dp, if (isOn) colors.secondary else Color.Transparent),
        content = content,
    )
}
