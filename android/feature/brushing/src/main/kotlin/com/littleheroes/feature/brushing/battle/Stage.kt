package com.littleheroes.feature.brushing.battle

import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * The battle is drawn in its own units and stretched to the screen: wide screens use a stage 800
 * units high, tall ones a stage 800 units wide. As battleLayout on the web.
 *
 * `T` is the row of teeth, `B` the villain, `GY` the gums. `P` says how far they move while the page
 * shows a panel.
 */
internal data class Stage(
    val W: Double, val H: Double, val TX: Double, val TY: Double, val TS: Double, val GY: Double, val BX: Double, val BY: Double,
    val BS: Double, val PX: Double, val PY: Double, val PT: Double, val BPX: Double, val BPY: Double, val PB: Double,
) {
    val isWide get() = W > H

    /** Where the song plays before the battle: x, y, width and height. */
    val songBig get() = Area(W / 2 - 310, if (isWide) 110.0 else 250.0, 620.0, 349.0)

    /** And during it. */
    val songSmall get() = Area(W - 376, 96.0, 356.0, 200.0)

    data class Area(val x: Double, val y: Double, val width: Double, val height: Double)

    companion object {
        private val WIDE = Stage(1280.0, 800.0, 372.0, 640.0, 0.98, 706.0, 590.0, 375.0, 590.0, -250.0, 0.0, 0.2, -200.0, -20.0, 0.0)
        private val TALL = Stage(800.0, 1280.0, 300.0, 985.0, 0.95, 1052.0, 400.0, 610.0, 690.0, 0.0, -530.0, 0.0, 0.0, -385.0, 0.42)

        fun of(width: Double, height: Double): Stage {
            val shape = if (width > 0 && height > 0) width / height else 1.6
            val wide = shape >= 1.15
            val base = if (wide) WIDE else TALL
            val own = base.W / base.H
            // Grow the stage along whichever side has room to spare, never squash it.
            val w = (if (shape > own) base.H * min(shape, 3.0) else base.W).roundToInt().toDouble()
            val h = (if (shape > own) base.H else base.W / max(shape, 0.4)).roundToInt().toDouble()
            val dx = (w - base.W) / 2
            val dy = h - base.H
            val aside = if (wide) dx * 0.4 else 0.0
            return base.copy(
                W = w, H = h, TX = base.TX + (dx * 0.35).coerceIn(0.0, 130.0), TY = base.TY + dy, GY = base.GY + dy,
                BX = base.BX + dx, BY = base.BY + dy * 0.5, PY = base.PY - dy * 0.6, BPY = base.BPY - dy * 0.35,
                PX = base.PX - aside, BPX = base.BPX - aside,
            )
        }
    }
}
