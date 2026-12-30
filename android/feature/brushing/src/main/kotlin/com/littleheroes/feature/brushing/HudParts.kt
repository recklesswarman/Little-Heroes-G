package com.littleheroes.feature.brushing

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.max
import androidx.compose.ui.unit.sp
import com.littleheroes.core.design.KidIconButton
import com.littleheroes.core.design.KidSound
import com.littleheroes.core.design.LocalKidSounds
import com.littleheroes.core.pictures.kidText
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.core.pictures.loadWebPicture

/** The buttons grow with the picture, and never get smaller than [of]'s and [title]'s least. */
internal class Units(
    val unit: Float, val isWide: Boolean,
    val isPhone: Boolean = false,
    /** What the phone keeps for its own clock and camera. On a tablet they have room of their own. */
    val top: Dp = 0.dp, val right: Dp = 0.dp,
    /** On an upright phone, the room left of the song video. */
    val beside: Dp? = null,
) {
    /** An upright phone, where only a few things fit beside each other. */
    val isNarrow get() = isPhone && !isWide

    fun of(units: Int, least: Int) = max((units * unit).dp, least.dp)
    fun size(units: Int, least: Int) = maxOf(units * unit, least.toFloat()).sp
}

internal val LocalUnits = staticCompositionLocalOf { Units(1f, true) }

@Composable
internal fun title(units: Int, least: Int): TextStyle = kidTitle(LocalUnits.current.size(units, least))

@Composable
internal fun words(units: Int, least: Int): TextStyle = kidText(LocalUnits.current.size(units, least))

/** The web's battle colors, the same by day and by night. */
internal object Inks {
    val glass = Color(0xD606101A)
    val panel = Color(0xFF09141E)
    val plain = Color(0xFF2B3640)
    val onPlain = Color(0xFFD8E4F1)
    val go = Color(0xFF54E98A)
    val onGo = Color(0xFF003919)
    val soft = Color(0xFFA8E8C0)
    val gold = Color(0xFFFFD76A)
    val onGold = Color(0xFF3A2400)
    val warn = Color(0xFFFFB961)
    val coin = Color(0xFFA3D3FF)
    val xp = Color(0xFFE6B3FF)
    val quiet = Color(0xFFBBCBBB)
}

internal enum class Tone(val back: Color, val ink: Color) {
    Plain(Inks.plain, Inks.onPlain), Go(Inks.go, Inks.onGo), Gold(Inks.gold, Inks.onGold)
}

@Composable
internal fun RoundButton(icon: ImageVector, label: String, onClick: () -> Unit, modifier: Modifier = Modifier, back: Color = Inks.glass) {
    KidIconButton(icon, label, onClick, modifier.size(LocalUnits.current.of(64, 48)), Color.White, back)
}

/** Tapped with the app's own small sound. */
@Composable
internal fun Modifier.tap(isEnabled: Boolean = true, onClick: () -> Unit): Modifier {
    val sounds = LocalKidSounds.current
    return clickable(isEnabled, role = Role.Button) {
        sounds.play(KidSound.Tap)
        onClick()
    }
}

/** A big choice with a few words about it. */
@Composable
internal fun Choice(icon: ImageVector, title: String, text: String, tone: Tone, onClick: () -> Unit, isOn: Boolean? = null) {
    val u = LocalUnits.current
    val shape = RoundedCornerShape(u.of(28, 20))
    val press = if (isOn == null) Modifier.tap(onClick = onClick) else Modifier.toggleable(isOn, role = Role.Switch) { onClick() }
    Row(
        Modifier.fillMaxWidth().clip(shape).background(tone.back).then(press).heightIn(min = u.of(98, 68)).padding(u.of(26, 14), 8.dp),
        Arrangement.spacedBy(u.of(20, 12)), Alignment.CenterVertically,
    ) {
        Icon(icon, null, Modifier.size(u.of(46, 30)), tone.ink)
        Column {
            Text(title, color = tone.ink, style = title(24, 17))
            Text(text, color = tone.ink, style = words(18, 14))
        }
    }
}

@Composable
internal fun WideButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, icon: ImageVector? = null, tone: Tone = Tone.Plain, isBig: Boolean = false) {
    val u = LocalUnits.current
    Row(
        modifier.clip(RoundedCornerShape(u.of(24, 18))).background(tone.back).tap(onClick = onClick)
            .heightIn(min = if (isBig) u.of(70, 54) else u.of(62, 48)).padding(u.of(20, 14), 6.dp),
        Arrangement.spacedBy(9.dp, Alignment.CenterHorizontally), Alignment.CenterVertically,
    ) {
        if (icon != null) Icon(icon, null, Modifier.size(u.of(30, 22)), tone.ink)
        Text(text, color = tone.ink, style = if (isBig) title(23, 18) else title(19, 15), textAlign = TextAlign.Center)
    }
}

/** On, off, or something between. */
@Composable
internal fun RowScope.Toggle(icon: ImageVector, text: String, isOn: Boolean, isSoft: Boolean = false, onClick: () -> Unit) {
    val u = LocalUnits.current
    val ink = if (isOn) Inks.onGo else Inks.onPlain
    Row(
        Modifier.weight(1f).clip(RoundedCornerShape(u.of(22, 16)))
            .background(if (isSoft) Inks.soft else if (isOn) Inks.go else Inks.plain)
            .tap(onClick = onClick).heightIn(min = u.of(62, 48)).padding(6.dp),
        Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally), Alignment.CenterVertically,
    ) {
        Icon(icon, null, Modifier.size(u.of(30, 22)), ink)
        Text(text, color = ink, style = title(17, 13), textAlign = TextAlign.Center)
    }
}

/** At the side on a wide screen, or from below on a tall one. Its words can scroll and its [foot] stays. */
@Composable
internal fun BoxScope.Panel(name: String, corner: (@Composable () -> Unit)? = null, foot: (@Composable ColumnScope.() -> Unit)? = null, body: @Composable ColumnScope.() -> Unit) {
    val u = LocalUnits.current
    val round = u.of(40, 24)
    val sides = PaddingSides(u.of(34, 16), u.of(24, 14))
    val place = if (u.isWide) {
        Modifier.align(Alignment.CenterEnd).fillMaxHeight().width(u.of(500, 380)).clip(RoundedCornerShape(topStart = round, bottomStart = round)).background(Inks.panel)
            .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Vertical + WindowInsetsSides.End))
    } else {
        Modifier.align(Alignment.BottomCenter).fillMaxWidth().clip(RoundedCornerShape(topStart = round, topEnd = round)).background(Inks.panel)
            .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom))
    }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val most = maxHeight * if (u.isWide) 1f else 0.72f
        // On a short screen the buttons scroll along, or nothing else would fit.
        val isShort = maxHeight < 480.dp
        val buttons: (@Composable () -> Unit)? = foot?.let { { Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(u.of(12, 8)), content = it) } }
        Column(place.heightIn(max = most).semantics { paneTitle = name }) {
            BoxWithConstraints(if (u.isWide) Modifier.weight(1f) else Modifier.weight(1f, fill = false)) {
                val all = maxHeight
                Column(
                    Modifier.verticalScroll(rememberScrollState()).fillMaxWidth()
                        .then(if (u.isWide) Modifier.heightIn(min = all) else Modifier).padding(sides.across, sides.along),
                    Arrangement.spacedBy(u.of(15, 10), Alignment.CenterVertically),
                ) {
                    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                        Text(name, Modifier.weight(1f).semantics { heading() }, Color.White, style = title(40, 24))
                        corner?.invoke()
                    }
                    body()
                    if (isShort) buttons?.invoke()
                }
            }
            if (buttons != null && !isShort) Box(Modifier.padding(sides.across, sides.along)) { buttons() }
        }
    }
}

private class PaddingSides(val across: Dp, val along: Dp)

@Composable
internal fun SmallTitle(text: String) = Text(text, Modifier.semantics { heading() }, Color.White, style = title(20, 15))

@Composable
internal fun Words(text: String, color: Color = MaterialTheme.colorScheme.onSurface) = Text(text, color = color, style = words(20, 15))

/** A bar that is [part] full. The words beside it say how much. */
@Composable
internal fun Track(part: Float, color: Color, modifier: Modifier = Modifier, back: Color = Inks.plain) {
    Box(modifier.fillMaxWidth().height(LocalUnits.current.of(16, 9)).clip(CircleShape).background(back)) {
        Box(Modifier.fillMaxWidth(part.coerceIn(0f, 1f)).fillMaxHeight().background(color, CircleShape))
    }
}

/** A round button with a ring that fills. */
@Composable
internal fun PowerButton(icon: ImageVector, text: String, spoken: String, part: Float, ring: Color, back: Color, ink: Color, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val u = LocalUnits.current
    val turn = part.coerceIn(0f, 1f)
    val rest = Color(0xFF24384A)
    Box(
        modifier.size(u.of(138, 88)).clip(CircleShape)
            .drawBehind {
                drawCircle(rest)
                drawArc(Brush.sweepGradient(listOf(ring, ring)), -90f, 360 * turn, true)
            }
            .clickable(role = Role.Button, onClick = onClick).semantics(mergeDescendants = true) { contentDescription = spoken }
            .padding(u.of(9, 6)).clip(CircleShape).background(back),
        Alignment.Center,
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(icon, null, Modifier.size(u.of(46, 28)), ink)
            Text(text, Modifier.semantics { contentDescription = "" }, ink, style = title(18, 14), maxLines = 1)
        }
    }
}

internal const val OWN_PICTURE = "own picture"

/** One of the drawn villains: the first of its four pictures, close to the face. */
@Composable
internal fun VillainFace(file: String, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val picture by produceState<ImageBitmap?>(null, file) { value = loadWebPicture(context, "/assets/battle/$file", 640)?.asImageBitmap() }
    Box(
        modifier.clip(RoundedCornerShape(0.dp)).drawBehind {
            val sheet = picture ?: return@drawBehind
            val side = size.width.toInt()
            drawImage(
                sheet, IntOffset.Zero, IntSize(sheet.width / 2, sheet.height / 2), IntOffset(0, (-0.12f * side).toInt()), IntSize(side, side),
                filterQuality = FilterQuality.Medium,
            )
        },
    )
}

/** A parent's own picture of a villain. Null without one, and until it has loaded, which may be never. */
@Composable
internal fun rememberOwnPicture(url: String?): ImageBitmap? {
    val context = LocalContext.current
    val picture by produceState<ImageBitmap?>(null, url) {
        value = null // Never the one of the villain that was here before.
        value = url?.let { loadWebPicture(context, it, 640) }?.asImageBitmap()
    }
    return picture
}

@Composable
internal fun RowScope.VillainButton(file: String, own: String?, name: String, isOn: Boolean, onClick: () -> Unit) {
    val u = LocalUnits.current
    val shape = RoundedCornerShape(u.of(22, 14))
    Column(
        Modifier.weight(1f).clip(shape).background(Inks.plain).border(4.dp, if (isOn) Inks.go else Color.Transparent, shape)
            .selectable(isOn, role = Role.RadioButton, onClick = onClick).padding(bottom = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        val face = Modifier.fillMaxWidth().height(if (u.isWide) u.of(62, 44) else u.of(100, 60))
        val picture = rememberOwnPicture(own)
        // It can have any shape, so all of it shows.
        if (picture == null) VillainFace(file, face) else Image(picture, null, face.testTag(OWN_PICTURE), contentScale = ContentScale.Fit)
        Text(name, Modifier.padding(horizontal = 6.dp, vertical = 4.dp), Color.White, style = title(14, 12), textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}
