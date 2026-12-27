package com.littleheroes.core.design

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import android.animation.ValueAnimator

/** Text sizes for kids' tablets: a little larger and bolder than on the parent's phone. */
object KidType {
    val title @Composable get() = MaterialTheme.typography.headlineMedium.copy(fontSize = 28.sp, lineHeight = 34.sp, fontWeight = FontWeight.ExtraBold)
    val section @Composable get() = MaterialTheme.typography.titleLarge.copy(fontSize = 20.sp, lineHeight = 26.sp, fontWeight = FontWeight.ExtraBold)
    val card @Composable get() = MaterialTheme.typography.titleLarge.copy(fontSize = 19.sp, lineHeight = 24.sp, fontWeight = FontWeight.ExtraBold)
    val button @Composable get() = MaterialTheme.typography.titleLarge.copy(fontSize = 20.sp, lineHeight = 26.sp, fontWeight = FontWeight.ExtraBold)
    val number @Composable get() = MaterialTheme.typography.titleLarge.copy(fontSize = 22.sp, lineHeight = 28.sp, fontWeight = FontWeight.ExtraBold)
    val body @Composable get() = MaterialTheme.typography.bodyLarge.copy(fontSize = 17.sp, lineHeight = 23.sp, letterSpacing = 0.sp, fontWeight = FontWeight.SemiBold)
}

/** What a big button does: green finishes, blue starts something, gold needs a photo or points, quiet is everything else. */
enum class KidTone { Green, Blue, Gold, Quiet }

private val KidTone.colors: Triple<Color, Color, Color>
    @Composable get() {
        val theme = MaterialTheme.colorScheme
        return when (this) {
            KidTone.Green -> Triple(theme.primary, theme.onPrimary, Color(0xFF1C8F4D))
            KidTone.Blue -> Triple(theme.tertiaryContainer, theme.onTertiary, Color(0xFF1F6FA8))
            KidTone.Gold -> Triple(theme.secondary, theme.onSecondary, Color(0xFFA86A12))
            KidTone.Quiet -> Triple(theme.surfaceContainerHighest, theme.onSurface, theme.surfaceContainerHighest)
        }
    }

/** A big button with a thick lower edge. While [busy] it can't be pressed again. [spoken] says more to TalkBack. */
@Composable
fun KidButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    tone: KidTone = KidTone.Green,
    icon: ImageVector? = null,
    enabled: Boolean = true,
    busy: Boolean = false,
    spoken: String = text,
) {
    val (face, ink, edge) = tone.colors
    val sounds = LocalKidSounds.current
    val shape = MaterialTheme.shapes.medium
    val working = stringResource(R.string.design_working)
    Box(
        modifier
            .alpha(if (enabled || busy) 1f else 0.5f)
            .clip(shape)
            .background(edge)
            .clickable(enabled = enabled && !busy, role = Role.Button) {
                sounds.play(KidSound.Tap)
                onClick()
            }
            .semantics {
                if (busy) contentDescription = working else if (spoken != text) contentDescription = spoken
            }
            .padding(bottom = 4.dp),
        propagateMinConstraints = true,
    ) {
        Row(
            Modifier.clip(shape).background(face).heightIn(min = 56.dp).padding(horizontal = 20.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            when {
                busy -> CircularProgressIndicator(Modifier.size(24.dp), color = ink, strokeWidth = 3.dp)
                icon != null -> Icon(icon, null, Modifier.size(24.dp), tint = ink)
            }
            Text(text, color = ink, style = KidType.button, textAlign = TextAlign.Center)
        }
    }
}

/** A round button with only a picture. [label] is what TalkBack says. */
@Composable
fun KidIconButton(
    icon: ImageVector,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    color: Color = MaterialTheme.colorScheme.onSurfaceVariant,
    background: Color = MaterialTheme.colorScheme.surfaceContainer,
) {
    val sounds = LocalKidSounds.current
    Box(
        modifier.size(52.dp).clip(CircleShape).background(background)
            .clickable(role = Role.Button) {
                sounds.play(KidSound.Tap)
                onClick()
            }
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { Icon(icon, null, Modifier.size(26.dp), tint = color) }
}

/** Reads [text] aloud, and stops when it is pressed again. */
@Composable
fun SpeakButton(text: String, modifier: Modifier = Modifier, label: String = stringResource(R.string.design_hear, text)) {
    val voice = LocalReadAloud.current
    val speaking = voice.speaking == text
    val colors = MaterialTheme.colorScheme
    KidIconButton(
        KidIcons.Speaker,
        if (speaking) stringResource(R.string.design_stop_reading) else label,
        onClick = { if (speaking) voice.stop() else voice.speak(text) },
        modifier = modifier.size(48.dp),
        color = if (speaking) colors.onPrimary else colors.onSurface,
        background = if (speaking) colors.primary else colors.surface,
    )
}

/** Gold points or coins in the header. */
@Composable
fun AmountChip(icon: ImageVector, amount: Long?, spoken: String, color: Color, modifier: Modifier = Modifier) {
    Row(
        modifier.heightIn(min = 52.dp).clip(CircleShape).background(MaterialTheme.colorScheme.surfaceContainer)
            .clearAndSetSemantics { contentDescription = spoken }.padding(horizontal = 18.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, Modifier.size(24.dp), tint = color)
        Text(amount?.toString() ?: "…", color = color, style = KidType.number, maxLines = 1)
    }
}

/** [points] and [coins] are null until the server or this tablet's copy has them. */
@Composable
fun PointsAndCoins(points: Long?, coins: Long?, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    val unknown = stringResource(R.string.design_not_loaded)
    FlowRow(modifier, Arrangement.spacedBy(10.dp), Arrangement.spacedBy(10.dp)) {
        AmountChip(KidIcons.Points, points, points?.let { pluralStringResource(R.plurals.design_points, it.toInt(), it.toInt()) } ?: unknown, colors.secondary)
        AmountChip(KidIcons.Coins, coins, coins?.let { pluralStringResource(R.plurals.design_coins, it.toInt(), it.toInt()) } ?: unknown, colors.tertiary)
    }
}

/** A rounded box for one thing, such as a quest or a pet. */
@Composable
fun KidCard(
    modifier: Modifier = Modifier,
    color: Color = MaterialTheme.colorScheme.surfaceContainer,
    padding: PaddingValues = PaddingValues(16.dp),
    content: @Composable ColumnScope.() -> Unit,
) {
    Surface(modifier, shape = MaterialTheme.shapes.large, color = color) {
        Column(Modifier.padding(padding), verticalArrangement = Arrangement.spacedBy(10.dp), content = content)
    }
}

/** Two or three choices side by side, of which one is on. */
@Composable
fun <T> KidSwitch(options: List<T>, selected: T, onSelect: (T) -> Unit, modifier: Modifier = Modifier, label: @Composable (T) -> String) {
    val colors = MaterialTheme.colorScheme
    val sounds = LocalKidSounds.current
    Row(
        modifier.clip(MaterialTheme.shapes.large).background(colors.surfaceContainerLowest).padding(4.dp).selectableGroup(),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        options.forEach { option ->
            val on = option == selected
            Box(
                Modifier.widthIn(min = 140.dp).heightIn(min = 48.dp).clip(MaterialTheme.shapes.medium)
                    .background(if (on) colors.primary else Color.Transparent)
                    .selectable(on, role = Role.Tab) {
                        sounds.play(KidSound.Tap)
                        onSelect(option)
                    }
                    .padding(horizontal = 20.dp),
                contentAlignment = Alignment.Center,
            ) { Text(label(option), color = if (on) colors.onPrimary else colors.onSurfaceVariant, style = KidType.card, maxLines = 1) }
        }
    }
}

/** A question or result over the screen. Put [KidButton]s in [buttons]. */
@Composable
fun KidDialog(
    title: String,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    text: String? = null,
    buttons: @Composable ColumnScope.() -> Unit,
) {
    Dialog(onDismiss, DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(
            modifier.padding(24.dp).widthIn(max = 520.dp).fillMaxWidth().semantics { paneTitle = title },
            shape = MaterialTheme.shapes.extraLarge,
            color = MaterialTheme.colorScheme.surfaceContainerHigh,
        ) {
            Column(
                Modifier.verticalScroll(rememberScrollState()).padding(28.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text(title, Modifier.semantics { heading() }, style = KidType.title, textAlign = TextAlign.Center)
                if (text != null) Text(text, style = KidType.body, textAlign = TextAlign.Center)
                buttons()
            }
        }
    }
}

/** Nothing here yet, or something that can't be shown, with what to do next. */
@Composable
fun KidEmpty(title: String, detail: String, modifier: Modifier = Modifier, icon: ImageVector? = null, action: (@Composable () -> Unit)? = null) {
    Column(
        modifier.fillMaxWidth().padding(32.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (icon != null) Icon(icon, null, Modifier.size(56.dp), tint = MaterialTheme.colorScheme.secondary)
        Text(title, Modifier.semantics { heading() }, style = KidType.title, textAlign = TextAlign.Center)
        Text(detail, Modifier.widthIn(max = 520.dp), style = KidType.body, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        action?.invoke()
    }
}

/** A quiet line at the top while there is no internet. */
@Composable
fun OfflineNote(modifier: Modifier = Modifier) {
    val words = stringResource(R.string.design_offline)
    Surface(modifier.fillMaxWidth(), color = MaterialTheme.colorScheme.surfaceContainerHigh) {
        CompositionLocalProvider(LocalContentColor provides MaterialTheme.colorScheme.onSurfaceVariant) {
            Text(words, Modifier.padding(horizontal = 24.dp, vertical = 6.dp).readAloud(words), style = MaterialTheme.typography.bodyLarge, textAlign = TextAlign.Center)
        }
    }
}

/** True when the tablet is set to show no animations. Then nothing should move by itself. */
@Composable
fun rememberReducedMotion(): Boolean {
    val context = LocalContext.current
    val still by remember(context) { mutableStateOf(!ValueAnimator.areAnimatorsEnabled()) }
    return still
}
