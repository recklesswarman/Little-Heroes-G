package com.littleheroes.feature.workout

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import com.littleheroes.core.design.rememberReducedMotion
import kotlin.math.min

private val skin = Color(0xFFC98D5F)
private val skinBehind = Color(0xFFB0784D)
private val shirt = Color(0xFF5FBAFF)
private val shirtBehind = Color(0xFF3D93D6)
private val shorts = Color(0xFF24415C)
private val shortsBehind = Color(0xFF1B3247)
private val shoes = Color(0xFFFF8A5C)
private val hair = Color(0xFF3A2418)
private val eyes = Color(0xFF24170F)
private val mouth = Color(0xFF7A2338)

private const val WIDTH = 260f
private const val HEIGHT = 250f
private const val HALF_TURN_MS = 520

/** Shows how to do a move. It holds still while not [isMoving], and when the tablet shows no animations. */
@Composable
internal fun HeroFigure(move: Pair<Pose, Pose>, isMoving: Boolean, description: String, modifier: Modifier = Modifier) {
    val held = remember { mutableFloatStateOf(0f) }
    if (isMoving && !rememberReducedMotion()) {
        val turn by rememberInfiniteTransition(label = "move").animateFloat(
            0f, 1f, infiniteRepeatable(tween(HALF_TURN_MS, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "turn",
        )
        Figure(move, description, modifier) { turn.also { held.floatValue = it } }
    } else {
        Figure(move, description, modifier) { held.floatValue }
    }
}

@Composable
private fun Figure(move: Pair<Pose, Pose>, description: String, modifier: Modifier, turn: () -> Float) {
    val lines = remember(move) { move.toList().map { PathParser().parsePathString(it.lines).toPath() } }
    Canvas(modifier.semantics { contentDescription = description }) {
        val size = min(size.width / WIDTH, size.height / HEIGHT)
        withTransform({
            translate((this@Canvas.size.width - WIDTH * size) / 2, (this@Canvas.size.height - HEIGHT * size) / 2)
            scale(size, size, Offset.Zero)
        }) {
            val now = turn()
            val (from, to) = move
            val p = FloatArray(from.points.size) { from.points[it] + (to.points[it] - from.points[it]) * now }
            drawOval(Color.Black, Offset(26f, 223f), Size(208f, 18f), alpha = 0.28f)
            val near = if (now < 0.5f) 0 else 1
            drawPath(lines[near], Color.White, alpha = 0.75f, style = Stroke(6f, cap = StrokeCap.Round))
            scale(if (from.isFlipped) -1f else 1f, 1f, Offset(WIDTH / 2, 0f)) { kid(p, from.toes) }
        }
    }
}

private fun FloatArray.at(i: Int) = Offset(this[i], this[i + 1])

private fun DrawScope.kid(p: FloatArray, toes: Int) {
    val neck = p.at(3)
    val hip = p.at(5)
    leg(hip, p.at(15), p.at(17), toes, shortsBehind, skinBehind)
    arm(neck, p.at(7), p.at(9), shirtBehind, skinBehind)
    val bend = p.at(23)
    drawPath(Path().apply { moveTo(neck.x, neck.y); quadraticTo(bend.x, bend.y, hip.x, hip.y) }, shirt, style = Stroke(42f, cap = StrokeCap.Round))
    drawCircle(shorts, 21.5f, hip)
    leg(hip, p.at(19), p.at(21), toes, shorts, skin)
    head(p[0], p[1], p[2])
    arm(neck, p.at(11), p.at(13), shirt, skin)
}

private fun DrawScope.limb(from: Offset, to: Offset, color: Color, width: Float) = drawLine(color, from, to, width, StrokeCap.Round)

private fun DrawScope.leg(hip: Offset, knee: Offset, foot: Offset, toes: Int, cloth: Color, skin: Color) {
    limb(hip, knee, cloth, 25f)
    limb(knee, foot, skin, 17f)
    limb(foot + Offset(-7f * toes, 5f), foot + Offset(10f * toes, 5f), shoes, 15f)
}

private fun DrawScope.arm(neck: Offset, elbow: Offset, hand: Offset, sleeve: Color, skin: Color) {
    val whole = Path().apply { moveTo(neck.x, neck.y); lineTo(elbow.x, elbow.y); lineTo(hand.x, hand.y) }
    drawPath(whole, skin, style = Stroke(14f, cap = StrokeCap.Round, join = StrokeJoin.Round))
    limb(neck, (neck + elbow) / 2f, sleeve, 19f)
    drawCircle(skin, 9f, hand)
}

private fun DrawScope.head(x: Float, y: Float, look: Float) {
    drawCircle(hair, 32f, Offset(x - look * 4, y - 4))
    drawCircle(skin, 27f, Offset(x + look * 3, y + 4))
    val fringe = Path().apply {
        moveTo(x - 27 + look * 3, y - 2)
        relativeQuadraticTo(8f, -24f, 28f, -22f)
        relativeQuadraticTo(20f, -1f, 26f, 22f)
        relativeQuadraticTo(-14f, -2f, -22f, -12f)
        relativeQuadraticTo(-12f, 12f, -32f, 12f)
        close()
    }
    drawPath(fringe, hair)
    val side = look * 8
    for (eye in listOf(-9f, 9f)) drawCircle(eyes, 3.6f, Offset(x + eye + side, y + 2))
    val smile = Path().apply { moveTo(x - 8 + side, y + 13); relativeQuadraticTo(8f, 9f, 16f, 0f) }
    drawPath(smile, mouth, style = Stroke(3.5f, cap = StrokeCap.Round))
}
