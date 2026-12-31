package com.littleheroes.core.design

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

/**
 * An icon from SVG path data on a 24 by 24 grid, drawn with a line like the sketches.
 * [filled] paths are also filled. An area makes its own icons with this, in its own module.
 */
fun kidIcon(vararg lines: String, filled: List<String> = emptyList(), stroke: Float = 2f): ImageVector {
    val ink = SolidColor(Color.White) // Icon() tints it.
    return ImageVector.Builder("kid", 24.dp, 24.dp, 24f, 24f).apply {
        filled.forEach { addPath(addPathNodes(it), fill = ink, stroke = ink, strokeLineWidth = stroke, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round) }
        lines.forEach { addPath(addPathNodes(it), stroke = ink, strokeLineWidth = stroke, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round) }
    }.build()
}

private fun circle(x: Float, y: Float, r: Float) = "M${x - r} ${y}a$r $r 0 1 0 ${2 * r} 0a$r $r 0 1 0 ${-2 * r} 0"

/** Icons that more than one area uses. */
object KidIcons {
    val Quests by lazy { kidIcon("M5 4l10 10M19 4L9 14M4 16l4 4M20 16l-4 4M6 18l3-3M18 18l-3-3") }
    val Map by lazy { kidIcon("M9 4L3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14") }
    val Pets by lazy { kidIcon(circle(7f, 10f, 1.8f), circle(12f, 7f, 1.8f), circle(17f, 10f, 1.8f), "M12 12c-3 0-5 3-4.5 5s3 1 4.5 1 4 1 4.5-1-1.5-5-4.5-5z") }
    val Shop by lazy { kidIcon("M4 10l1-6h14l1 6M5 10v10h14V10M4 10h16M10 20v-5h4v5") }
    val Arcade by lazy { kidIcon("M7 7h10a5 5 0 0 1 5 5v1a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5v-1a5 5 0 0 1 5-5z", "M7 10.5v4M5 12.5h4M15.500 12h.01M18 14h.01") }
    val HeroHq by lazy { kidIcon("M4 11.5L12 5l8 6.5M6.5 10v9h11v-9M10 19v-5h4v5") }
    val Points by lazy { kidIcon(filled = listOf("M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z")) }
    val Coins by lazy { kidIcon(circle(12f, 12f, 8.5f), circle(12f, 12f, 4.5f)) }
    val Lock by lazy { kidIcon("M7 11h10a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2z", "M8 11V8a4 4 0 0 1 8 0v3") }
    val Back by lazy { kidIcon("M14.5 5.500L8 12l6.500 6.500", stroke = 2.5f) }
    val Close by lazy { kidIcon("M6 6l12 12M18 6L6 18", stroke = 2.5f) }
    val Check by lazy { kidIcon("M5 12.5l4.5 4.5L19 7.5", stroke = 3f) }
    val Clock by lazy { kidIcon(circle(12f, 12f, 8.5f), "M12 7v5l3 2") }
    val Camera by lazy { kidIcon("M4 8h4l1.500-2.500h5L16 8h4v11H4z", circle(12f, 13f, 3.2f)) }
    val Speaker by lazy { kidIcon("M4 10v4h4l5 4V6L8 10zM16 9c1.500 1.500 1.500 4.500 0 6M18.500 6.500c3 3 3 8 0 11") }
    val TryAgain by lazy { kidIcon("M5 12a7 7 0 1 1 2 5M5 12V7M5 12h5") }
    val Message by lazy { kidIcon("M4 12l16-8-5 16-4-6zM11 14l9-10") }
    val Heart by lazy { kidIcon(filled = listOf("M12 20C5 15 3 11.500 3 8.500a4.500 4.500 0 0 1 9-1 4.500 4.500 0 0 1 9 1c0 3-2 6.500-9 11.500z")) }
    val Microphone by lazy { kidIcon("M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z", "M5.5 11a6.500 6.500 0 0 0 13 0M12 17.500V21") }
    val Play by lazy { kidIcon(filled = listOf("M8 5l11 7-11 7z")) }
    val Stop by lazy { kidIcon(filled = listOf("M7 7h10v10H7z")) }
    val Write by lazy { kidIcon("M4 20l1-5L16 4l4 4L9 19z") }
    val Bin by lazy { kidIcon("M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13") }
}
