package com.littleheroes.core.pictures

import androidx.annotation.DrawableRes
import androidx.annotation.PluralsRes
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.ScrollableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.vectorResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/*
 * Parts the shop, the pets and Hero HQ share. Sizes and colors are from the approved sketches.
 */

object KidColors {
    /** Behind a picture of an item. */
    val pictureBack = Color(0xFF1B3144)
    val spark = Color(0xFFE6B3FF)
    internal val buttonEdge = Color(0xFF1C8F4D)
}

/** Names, prices and buttons. */
@Composable
fun kidTitle(size: TextUnit): TextStyle =
    MaterialTheme.typography.titleLarge.copy(fontSize = size, lineHeight = size * 1.22f, letterSpacing = 0.sp)

/** Everything a kid reads or has read to them. */
@Composable
fun kidText(size: TextUnit): TextStyle =
    MaterialTheme.typography.bodyLarge.copy(fontSize = size, lineHeight = size * 1.38f, letterSpacing = 0.sp)

/** Green is the usual one. Blue starts a battle, and gold sends a photo. */
enum class KidTone(internal val edge: Color) { Green(KidColors.buttonEdge), Blue(Color(0xFF1F6FA8)), Gold(Color(0xFFA86A12)) }

/** The one big button. While [busy] it can't be pressed again. [spoken] is for TalkBack, when many buttons say the same. */
@Composable
fun KidButton(
    text: String, onClick: () -> Unit, modifier: Modifier = Modifier, busy: Boolean = false, enabled: Boolean = true,
    tone: KidTone = KidTone.Green, icon: ImageVector? = null, spoken: String? = null,
) {
    val colors = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(20.dp)
    val press = remember { MutableInteractionSource() }
    val isPressed by press.collectIsPressedAsState()
    val down by animateFloatAsState(if (isPressed) 4f else 0f, label = "press")
    Box(modifier.fillMaxWidth().padding(bottom = 5.dp)) {
        Box(Modifier.matchParentSize().offset(y = 5.dp).background(tone.edge, shape))
        Surface(
            onClick = onClick,
            modifier = Modifier.fillMaxWidth().offset { IntOffset(0, down.dp.roundToPx()) },
            enabled = enabled && !busy,
            shape = shape,
            color = when (tone) {
                KidTone.Green -> colors.primary
                KidTone.Blue -> colors.tertiaryContainer
                KidTone.Gold -> colors.secondary
            },
            contentColor = when (tone) {
                KidTone.Green -> colors.onPrimary
                KidTone.Blue -> colors.onTertiary
                KidTone.Gold -> colors.onSecondary
            },
            interactionSource = press,
        ) { ButtonFace(text, busy, icon, spoken) }
    }
}

/** A second choice, or one that is already made. */
@Composable
fun KidQuietButton(
    text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, busy: Boolean = false,
    @DrawableRes icon: Int? = null, spoken: String? = null,
) {
    Surface(
        onClick = onClick,
        modifier = modifier.fillMaxWidth(),
        enabled = enabled && !busy,
        shape = RoundedCornerShape(20.dp),
        color = MaterialTheme.colorScheme.surfaceContainerHighest,
        contentColor = MaterialTheme.colorScheme.onSurface,
    ) { ButtonFace(text, busy, icon?.let { ImageVector.vectorResource(it) }, spoken) }
}

@Composable
private fun ButtonFace(text: String, busy: Boolean, icon: ImageVector?, spoken: String?) {
    Row(
        Modifier.heightIn(min = 64.dp).padding(horizontal = 16.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (busy) CircularProgressIndicator(Modifier.size(24.dp), color = LocalContentColor.current, strokeWidth = 3.dp)
        if (icon != null && !busy) Icon(icon, null, Modifier.size(24.dp))
        val words = if (spoken == null) Modifier else Modifier.semantics { contentDescription = spoken }
        Text(text, words, style = kidTitle(22.sp), textAlign = TextAlign.Center)
    }
}

data class KidTab<T>(val value: T, val text: String, @param:DrawableRes val icon: Int? = null)

/** Two or more halves of a page, all in sight. */
@Composable
fun <T> KidTabs(tabs: List<KidTab<T>>, chosen: T, onChoose: (T) -> Unit, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    BoxWithConstraints(modifier.background(colors.surfaceContainerLowest, RoundedCornerShape(20.dp)).padding(4.dp)) {
        // In a small window, or with large text, the words need the room more than the signs do.
        val room = maxWidth / tabs.size
        val hasIcons = room / LocalDensity.current.fontScale >= 120.dp
        // Many halves on a phone: the sign goes above a small word, so that every word gets the same size.
        val isStacked = room < 80.dp && tabs.all { it.icon != null }
        if (isStacked) {
            Row(Modifier.selectableGroup(), Arrangement.spacedBy(2.dp)) {
                for (tab in tabs) StackedTab(tab, tab.value == chosen, Modifier.weight(1f)) { onChoose(tab.value) }
            }
            return@BoxWithConstraints
        }
        Row(Modifier.selectableGroup(), Arrangement.spacedBy(4.dp)) {
            for (tab in tabs) {
                val isOn = tab.value == chosen
                val ink = if (isOn) colors.onPrimary else colors.onSurfaceVariant
                Row(
                    Modifier.weight(1f).clip(RoundedCornerShape(16.dp))
                        .background(if (isOn) colors.primary else Color.Transparent)
                        .selectable(isOn, role = Role.Tab) { onChoose(tab.value) }
                        .heightIn(min = 48.dp).padding(horizontal = 6.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (tab.icon != null && hasIcons) Icon(painterResource(tab.icon), null, Modifier.size(20.dp), tint = ink)
                    // A word never breaks in two: with very large text it gets a little smaller instead.
                    Text(
                        tab.text, color = ink, style = kidTitle(18.sp), textAlign = TextAlign.Center,
                        maxLines = 1, softWrap = false, autoSize = TextAutoSize.StepBased(minFontSize = 10.sp, maxFontSize = 18.sp, stepSize = 0.5.sp),
                    )
                }
            }
        }
    }
}

@Composable
private fun <T> StackedTab(tab: KidTab<T>, isOn: Boolean, modifier: Modifier, onChoose: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val ink = if (isOn) colors.onPrimary else colors.onSurfaceVariant
    Column(
        modifier.clip(RoundedCornerShape(16.dp)).background(if (isOn) colors.primary else Color.Transparent)
            .selectable(isOn, role = Role.Tab, onClick = onChoose).heightIn(min = 52.dp).padding(vertical = 5.dp),
        Arrangement.spacedBy(2.dp, Alignment.CenterVertically),
        Alignment.CenterHorizontally,
    ) {
        if (tab.icon != null) Icon(painterResource(tab.icon), null, Modifier.size(20.dp), tint = ink)
        // There is no room for large text here. All words stay as large as each other instead.
        val size = 13.sp / LocalDensity.current.fontScale.coerceAtLeast(1f)
        Text(
            tab.text, color = ink, style = kidTitle(size), textAlign = TextAlign.Center,
            maxLines = 1, softWrap = false, autoSize = TextAutoSize.StepBased(minFontSize = size * 0.6f, maxFontSize = size, stepSize = 0.25.sp),
        )
    }
}

/**
 * Cards in rows of as many as fit, for a page that scrolls as a whole. A list that scrolls by itself is a LazyVerticalGrid.
 * [cell] is how wide a card is at least; two always fit beside each other.
 */
@Composable
fun <T> KidCards(items: List<T>, cell: Dp, modifier: Modifier = Modifier, gap: Dp = 12.dp, content: @Composable (T) -> Unit) = BoxWithConstraints(modifier) {
    val across = ((maxWidth + gap) / (cell + gap)).toInt().coerceAtLeast(2)
    Column(Modifier.selectableGroup(), Arrangement.spacedBy(gap)) {
        for (row in items.chunked(across)) {
            Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                for (item in row) Box(Modifier.weight(1f)) { content(item) }
                repeat(across - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

/** The end of a page fades out while there is more below it, so that a card is not cut off hard above the navigation. [page] is the color behind it. */
@Composable
fun Modifier.softEnd(scroll: ScrollableState, page: Color = MaterialTheme.colorScheme.background): Modifier {
    return drawWithContent {
        drawContent()
        if (scroll.canScrollForward) {
            val top = size.height - 28.dp.toPx()
            drawRect(Brush.verticalGradient(listOf(page.copy(alpha = 0f), page), top, size.height), Offset(0f, top))
        }
    }
}

/** A small filter. [sides] is the room beside the word. */
@Composable
fun KidPill(text: String, isOn: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, sides: Dp = 18.dp) {
    val colors = MaterialTheme.colorScheme
    Surface(
        selected = isOn,
        onClick = onClick,
        modifier = modifier,
        shape = RoundedCornerShape(24.dp),
        color = colors.surfaceContainer,
        contentColor = colors.onSurface,
        border = BorderStroke(2.dp, if (isOn) colors.primary else Color.Transparent),
    ) {
        Box(Modifier.heightIn(min = 48.dp).padding(horizontal = sides), contentAlignment = Alignment.Center) {
            Text(text, style = MaterialTheme.typography.titleSmall.copy(fontSize = 16.sp))
        }
    }
}

/** Reads something aloud. [description] says what. */
@Composable
fun SpeakButton(description: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Surface(
        onClick = onClick,
        modifier = modifier.size(48.dp).semantics { contentDescription = description },
        shape = CircleShape,
        color = MaterialTheme.colorScheme.surfaceContainerHighest,
        contentColor = MaterialTheme.colorScheme.onSurface,
    ) {
        Box(contentAlignment = Alignment.Center) { Icon(painterResource(R.drawable.kid_speaker), null, Modifier.size(24.dp)) }
    }
}

enum class Money(@param:DrawableRes internal val icon: Int, @param:PluralsRes internal val words: Int) {
    Points(R.drawable.kid_star, R.plurals.kid_points),
    Coins(R.drawable.kid_coin, R.plurals.kid_coins),
    Sparks(R.drawable.kid_spark, R.plurals.kid_sparks),
    ;

    val color: Color
        @Composable get() = when (this) {
            Points -> MaterialTheme.colorScheme.secondary
            Coins -> MaterialTheme.colorScheme.tertiary
            Sparks -> KidColors.spark
        }
}

/** "50" with its picture. TalkBack says "50 coins". */
@Composable
fun Price(amount: Long, money: Money, size: TextUnit, modifier: Modifier = Modifier) {
    val spoken = pluralStringResource(money.words, amount.coerceIn(0, Int.MAX_VALUE.toLong()).toInt(), amount.toString())
    Row(
        modifier.clearAndSetSemantics { contentDescription = spoken },
        horizontalArrangement = Arrangement.spacedBy(5.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(painterResource(money.icon), null, Modifier.size((size.value * 1.1f).dp), tint = money.color)
        Text(amount.toString(), color = money.color, style = kidTitle(size))
    }
}

/** How far along the kid is with saving up. The [words] say it too. */
@Composable
fun KidSaving(have: Long, cost: Long, words: String, color: Color) {
    KidBar((have.toFloat() / cost).coerceIn(0.04f, 1f), color, 20.dp)
    Text(words, style = kidTitle(20.sp))
}

/** A bar that is [part] full. It says nothing to TalkBack, so put words beside it. */
@Composable
fun KidBar(part: Float, color: Color, height: Dp, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(50)
    Box(
        modifier.fillMaxWidth().height(height).clip(shape)
            .background(MaterialTheme.colorScheme.surfaceContainerHighest).clearAndSetSemantics {},
    ) { Box(Modifier.fillMaxWidth(part.coerceIn(0f, 1f)).height(height).background(color, shape)) }
}
