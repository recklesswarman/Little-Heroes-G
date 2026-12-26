package com.littleheroes.feature.security

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathOperation
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import com.littleheroes.core.data.Bedtime
import java.time.LocalTime

private const val DAY = 24 * 60

/** How far through a day that starts at noon, from 0 to 1. */
private fun sinceNoon(time: LocalTime) = ((time.hour * 60 + time.minute + DAY / 2) % DAY) / DAY.toFloat()

/** Where bedtime lies in a day from noon to noon: two parts when it goes on over noon. */
internal fun bedtimeParts(start: LocalTime, end: LocalTime): List<ClosedFloatingPointRange<Float>> {
    val from = sinceNoon(start)
    val to = sinceNoon(end)
    return if (from < to) listOf(from..to) else listOf(from..1f, 0f..to).filter { it.start < it.endInclusive }
}

/** A day from noon to noon with bedtime in the dark, so a night is one piece. */
@Composable
internal fun DayPicture(bedtime: Bedtime, clock: Clock, modifier: Modifier = Modifier) {
    val start = clock.short(bedtime.start)
    val end = clock.short(bedtime.end)
    val spoken = stringResource(R.string.security_bedtime_picture, start, end)
    val colors = MaterialTheme.colorScheme
    val measurer = rememberTextMeasurer()
    val style = MaterialTheme.typography.labelMedium.copy(color = colors.onSurfaceVariant)
    val noon = measurer.measure(stringResource(R.string.security_noon), style)
    val startText = measurer.measure(start, style)
    val endText = measurer.measure(end, style)
    val textHeight = with(LocalDensity.current) { noon.size.height.toDp() }

    Canvas(
        modifier.fillMaxWidth().height(28.dp + 8.dp + textHeight).semantics {
            role = Role.Image
            contentDescription = spoken
        },
    ) {
        val bar = Size(size.width, 28.dp.toPx())
        val rounded = Path().apply { addRoundRect(RoundRect(Rect(Offset.Zero, bar), CornerRadius(bar.height / 2))) }
        val parts = bedtimeParts(bedtime.start, bedtime.end)
        clipPath(rounded) {
            drawRect(colors.primary, size = bar)
            parts.forEach {
                val left = it.start * bar.width
                drawRect(colors.onTertiary, Offset(left, 0f), Size(it.endInclusive * bar.width - left, bar.height))
            }
            val widest = parts.maxBy { it.endInclusive - it.start }
            if ((widest.endInclusive - widest.start) * bar.width > 40.dp.toPx()) {
                val middle = Offset((widest.start + widest.endInclusive) / 2 * bar.width, bar.height / 2)
                nightSky(middle, colors.tertiary, colors.onSurface, (widest.endInclusive - widest.start) * bar.width)
            }
        }
        labels(
            // The first ones matter most: a later one is left out where it would run into them.
            listOf(
                startText to sinceNoon(bedtime.start) * size.width,
                endText to sinceNoon(bedtime.end) * size.width,
                noon to 0f,
                noon to size.width,
            ),
            top = bar.height + 8.dp.toPx(),
        )
    }
}

private fun DrawScope.nightSky(middle: Offset, stars: Color, moon: Color, width: Float) {
    val r = 8.dp.toPx()
    val whole = Path().apply { addOval(Rect(middle, r)) }
    val bite = Path().apply { addOval(Rect(middle + Offset(r * 0.6f, -r * 0.4f), r * 0.9f)) }
    drawPath(Path.combine(PathOperation.Difference, whole, bite), moon)
    if (width < 110.dp.toPx()) return
    listOf(-48 to -4, -24 to 5, 24 to -5, 48 to 4).forEach { (x, y) ->
        drawCircle(stars, 1.8.dp.toPx(), middle + Offset(x.dp.toPx(), y.dp.toPx()))
    }
}

private fun DrawScope.labels(wanted: List<Pair<TextLayoutResult, Float>>, top: Float) {
    val gap = 6.dp.toPx()
    val taken = mutableListOf<ClosedFloatingPointRange<Float>>()
    wanted.forEach { (text, center) ->
        val width = text.size.width.toFloat()
        val left = (center - width / 2).coerceIn(0f, (size.width - width).coerceAtLeast(0f))
        if (taken.any { left < it.endInclusive + gap && left + width > it.start - gap }) return@forEach
        taken += left..(left + width)
        drawText(text, topLeft = Offset(left, top))
    }
}
