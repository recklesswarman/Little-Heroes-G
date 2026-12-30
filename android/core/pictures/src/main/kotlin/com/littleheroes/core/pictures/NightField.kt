package com.littleheroes.core.pictures

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path

/** A field at night, and the dark the pet's picture fades into. */
@Composable
fun BoxScope.NightField() {
    Canvas(Modifier.matchParentSize()) {
        drawRect(Color(0xFF12304A))
        // Drawn on a sheet of 774 by 396 that fills the whole scene.
        val unit = maxOf(size.width / 774, size.height / 396)
        val left = (size.width - 774 * unit) / 2
        val top = (size.height - 396 * unit) / 2
        fun at(x: Float, y: Float) = Offset(left + x * unit, top + y * unit)
        drawCircle(Color(0xFFFFE9B8), 26 * unit, at(292f, 40f))
        for ((x, y) in listOf(330f to 100f, 470f to 34f, 600f to 60f, 262f to 130f, 560f to 130f)) drawCircle(Color(0xFFCFE6FF), 3 * unit, at(x, y))
        fun hill(color: Color, start: Float, a: Offset, b: Offset, top: Offset, c: Offset, end: Offset) = drawPath(
            Path().apply {
                at(0f, start).let { moveTo(it.x, it.y) }
                cubicTo(at(a.x, a.y).x, at(a.x, a.y).y, at(b.x, b.y).x, at(b.x, b.y).y, at(top.x, top.y).x, at(top.x, top.y).y)
                quadraticTo(at(c.x, c.y).x, at(c.x, c.y).y, at(end.x, end.y).x, at(end.x, end.y).y)
                lineTo(size.width, size.height)
                lineTo(0f, size.height)
                close()
            },
            color,
        )
        hill(Color(0xFF17513F), 250f, Offset(120f, 190f), Offset(230f, 240f), Offset(380f, 216f), Offset(640f, 170f), Offset(774f, 216f))
        hill(Color(0xFF1F6B4C), 304f, Offset(160f, 264f), Offset(320f, 320f), Offset(480f, 294f), Offset(690f, 274f), Offset(774f, 294f))
    }
}
