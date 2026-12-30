package com.littleheroes.feature.learning

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.littleheroes.feature.learning.quiz.MathPicture
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

private val blue = Color(0xFF38BDF8)
private val yellow = Color(0xFFFBBF24)
private val crossed = Color(0xFF64748B)
private val line = Color(0xFFE2E8F0)
private val green = Color(0xFF34D399)
private val empty = Color(0xFF0F2334)

/** The same pictures as shared/mathVisuals.js, in the same measures. */
@Composable
internal fun MathPictureView(picture: MathPicture, modifier: Modifier = Modifier) {
    val words = when (picture) {
        is MathPicture.TenFrame -> when {
            picture.countsOnly -> pluralStringResource(R.plurals.learning_frame_only, picture.first, picture.first)
            picture.takesAway -> stringResource(R.string.learning_frame_minus, picture.first, picture.second)
            else -> stringResource(R.string.learning_frame, picture.first, picture.second)
        }
        is MathPicture.NumberLine -> stringResource(if (picture.jump >= 0) R.string.learning_line_up else R.string.learning_line_down, picture.start, abs(picture.jump))
        is MathPicture.Blocks -> stringResource(R.string.learning_blocks, picture.tens, picture.ones)
    }
    val size = picture.measure()
    val measurer = rememberTextMeasurer()
    val most = if (picture is MathPicture.NumberLine) 740.dp else 460.dp
    Canvas(modifier.sizeIn(maxWidth = most, maxHeight = 150.dp).aspectRatio(size.width / size.height).semantics { contentDescription = words }) {
        scale(this.size.width / size.width, Offset.Zero) {
            when (picture) {
                is MathPicture.TenFrame -> tenFrame(picture)
                is MathPicture.NumberLine -> numberLine(picture, measurer)
                is MathPicture.Blocks -> blocks(picture)
            }
        }
    }
}

private val MathPicture.TenFrame.total get() = if (takesAway || countsOnly) first else first + second

private fun MathPicture.measure(): Size = when (this) {
    is MathPicture.TenFrame -> Size(if (total > 10) 424f else 208f, 88f)
    is MathPicture.NumberLine -> Size((to - from) * 28f + 40, 92f)
    is MathPicture.Blocks -> Size(max(80f, 8f + tens * 20 + if (ones > 0) 24 + (ones + 4) / 5 * 16 else 0), 132f)
}

private fun DrawScope.tenFrame(frame: MathPicture.TenFrame) {
    for (dot in 0 until if (frame.total > 10) 20 else 10) {
        val x = 4f + dot / 10 * 216 + dot % 5 * 40
        val y = 4f + dot % 10 / 5 * 40
        drawRect(empty, Offset(x, y), Size(40f, 40f))
        drawRect(line, Offset(x, y), Size(40f, 40f), style = Stroke(2f))
        if (dot >= frame.total) continue
        val center = Offset(x + 20, y + 20)
        val isCrossed = frame.takesAway && dot >= frame.first - frame.second
        val isSecond = !frame.takesAway && !frame.countsOnly && dot >= frame.first
        drawCircle(if (isCrossed) crossed else if (isSecond) yellow else blue, 14f, center)
        if (isCrossed) {
            drawLine(Color.White, center + Offset(-12f, -12f), center + Offset(12f, 12f), 4f, StrokeCap.Round)
            drawLine(Color.White, center + Offset(12f, -12f), center + Offset(-12f, 12f), 4f, StrokeCap.Round)
        }
    }
}

private fun DrawScope.numberLine(numbers: MathPicture.NumberLine, measurer: TextMeasurer) {
    fun x(n: Int) = 20f + (n - numbers.from) * 28
    val end = (numbers.start + numbers.jump).coerceIn(numbers.from, numbers.to)
    drawLine(line, Offset(x(numbers.from) - 8, 62f), Offset(x(numbers.to) + 8, 62f), 3f)
    for (n in numbers.from..numbers.to) {
        val isBig = n % 5 == 0
        drawLine(line, Offset(x(n), if (isBig) 52f else 56f), Offset(x(n), if (isBig) 72f else 68f), if (isBig) 3f else 2f)
        val isHidden = numbers.hidesEnd && n == end
        // Sized in the picture's own measures, whatever the tablet's text size is.
        val label = measurer.measure(if (isHidden) "?" else n.toString(), TextStyle(if (isHidden) yellow else line, 12.sp, FontWeight.Bold), density = Density(1f))
        drawText(label, topLeft = Offset(x(n) - label.size.width / 2f, 75f))
    }
    if (end != numbers.start) {
        val top = max(6f, 56f - abs(end - numbers.start) * 6)
        val hop = Path().apply {
            moveTo(x(numbers.start), 56f)
            quadraticTo((x(numbers.start) + x(end)) / 2, top, x(end), 56f)
        }
        drawPath(hop, green, style = Stroke(4f, cap = StrokeCap.Round))
        drawCircle(green, 5f, Offset(x(end), 56f))
    }
    drawCircle(blue, 7f, Offset(x(numbers.start), 62f))
}

private fun DrawScope.blocks(blocks: MathPicture.Blocks) {
    fun cube(x: Float, y: Float, color: Color, edge: Color) {
        drawRect(color, Offset(x, y), Size(12f, 12f))
        drawRect(edge, Offset(x, y), Size(12f, 12f), style = Stroke(1.5f))
    }
    for (rod in 0 until min(9, blocks.tens)) for (i in 0 until 10) cube(6f + rod * 20, 6f + i * 12, green, Color(0xFF065F46))
    for (i in 0 until min(9, blocks.ones)) cube(24f + blocks.tens * 20 + i / 5 * 16, 6f + (9 - i % 5) * 12, yellow, Color(0xFF92400E))
}
