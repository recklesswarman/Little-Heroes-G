package com.littleheroes.feature.brushing.battle

/** Every color in the battle is 0xAARRGGBB. */
internal const val WHITE = 0xFFFFFFFF

internal fun rgba(red: Int, green: Int, blue: Int, alpha: Double): Long =
    ((alpha.coerceIn(0.0, 1.0) * 255).roundUp() shl 24) or (red.toLong() shl 16) or (green.toLong() shl 8) or blue.toLong()

private fun Double.roundUp() = (this + 0.5).toLong()

/** The same color, as see-through as [alpha] (0 to 0xFF) says. */
internal fun Long.alpha(alpha: Int): Long = (this and 0xFFFFFF) or (alpha.toLong() shl 24)

/**
 * Draws as a web canvas does, with the web's names, so the battle's pictures are the same lines of
 * code in both apps: a path is built first and then filled or stroked, and [save] keeps the styles too.
 */
internal interface Pen {
    var fillStyle: Long
    var fillGradient: Gradient?
    var strokeStyle: Long
    var strokeGradient: Gradient?
    var lineWidth: Double
    var lineCap: String
    var lineJoin: String
    var lineDashOffset: Double
    var globalAlpha: Double
    var fontSize: Double
    var textAlign: String

    /** Paints only where something is already. */
    var isAtop: Boolean

    fun save()
    fun restore()
    fun translate(x: Double, y: Double)
    fun rotate(angle: Double)
    fun scale(x: Double, y: Double)

    /** Replaces every move, turn and stretch so far. */
    fun setTransform(a: Double, b: Double, c: Double, d: Double, e: Double, f: Double)

    fun beginPath()
    fun closePath()
    fun moveTo(x: Double, y: Double)
    fun lineTo(x: Double, y: Double)
    fun quadraticCurveTo(x1: Double, y1: Double, x: Double, y: Double)
    fun bezierCurveTo(x1: Double, y1: Double, x2: Double, y2: Double, x: Double, y: Double)
    fun arc(x: Double, y: Double, radius: Double, from: Double, to: Double)
    fun ellipse(x: Double, y: Double, rx: Double, ry: Double, turn: Double, from: Double, to: Double)
    fun roundRect(x: Double, y: Double, width: Double, height: Double, radius: Double)

    fun fill()
    fun stroke()
    fun clip()
    fun fillRect(x: Double, y: Double, width: Double, height: Double)
    fun strokeRect(x: Double, y: Double, width: Double, height: Double)
    fun setLineDash(vararg dash: Double)

    fun measureText(text: String): Double
    fun fillText(text: String, x: Double, y: Double)
    fun strokeText(text: String, x: Double, y: Double)

    fun drawImage(picture: Picture, x: Double, y: Double, width: Double, height: Double)

    /** One part of [picture], stretched to the last four. */
    fun drawImage(
        picture: Picture, fromX: Double, fromY: Double, fromWidth: Double, fromHeight: Double,
        x: Double, y: Double, width: Double, height: Double,
    )

    fun createLinearGradient(x0: Double, y0: Double, x1: Double, y1: Double) = Gradient(x0, y0, null, x1, y1, null)
    fun createRadialGradient(x0: Double, y0: Double, r0: Double, x1: Double, y1: Double, r1: Double) = Gradient(x0, y0, r0, x1, y1, r1)
}

/** With radii it spreads from one circle to the other, else along a line. */
internal class Gradient(val x0: Double, val y0: Double, val r0: Double?, val x1: Double, val y1: Double, val r1: Double?) {
    val stops = mutableListOf<Pair<Double, Long>>()
    fun addColorStop(at: Double, color: Long) {
        stops += at to color
    }
}

/** A picture in memory. Until it is read, [ok] is false and nothing of it is drawn. */
internal interface Picture {
    val ok: Boolean
    val width: Double
    val height: Double

    /** Of the top left quarter, 100 by 100 points in rows: is something drawn there? */
    val solid: BooleanArray?
}

/** A picture the battle draws itself, to use in another. */
internal interface Layer : Picture {
    val pen: Pen

    /** An empty sheet of this size, with a pen as new. */
    fun clear(width: Double, height: Double)
}

/** Where the battle gets its pictures. */
internal interface Art {
    /** @param file in the web's `assets/battle` folder */
    fun picture(file: String): Picture

    /** Four pictures from the web, two by two, as a drawn villain's are. */
    fun sheet(looks: List<String>): Picture

    /** A picture from the web, such as the kid's weapon. */
    fun web(url: String): Picture

    /** The villain all in gold, or as it is until the gold one is ready. */
    fun golden(picture: Picture): Picture
    fun layer(): Layer

    /** A layer that is cleared and drawn anew in every frame. */
    fun movingLayer(): Layer = layer()
}
