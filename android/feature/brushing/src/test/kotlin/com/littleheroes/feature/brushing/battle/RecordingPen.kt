package com.littleheroes.feature.brushing.battle

import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin

/** Writes down each thing it paints, just as `Recorder` in scripts/android/play-battle.mjs does. */
internal class RecordingPen(private val name: String, private val out: (List<Any>) -> Unit) : Pen {
    private var style = Style()
    private val stack = mutableListOf<Style>()
    private var path = mutableListOf<Any>()

    private data class Style(
        val m: List<Double> = listOf(1.0, 0.0, 0.0, 1.0, 0.0, 0.0), val fill: List<Any> = listOf(0xFF000000), val stroke: List<Any> = listOf(0xFF000000),
        val width: Double = 1.0, val cap: String = "butt", val join: String = "miter", val dash: List<Double> = emptyList(),
        val dashAt: Double = 0.0, val alpha: Double = 1.0, val size: Double = 10.0, val align: String = "start", val isAtop: Boolean = false,
    )

    fun fresh() {
        style = Style()
        path = mutableListOf()
    }

    override var fillStyle: Long
        get() = style.fill.single() as Long
        set(value) {
            style = style.copy(fill = listOf(value))
        }
    override var fillGradient: Gradient?
        get() = error("not read")
        set(value) {
            style = style.copy(fill = all(requireNotNull(value)))
        }
    override var strokeStyle: Long
        get() = style.stroke.single() as Long
        set(value) {
            style = style.copy(stroke = listOf(value))
        }
    override var strokeGradient: Gradient?
        get() = error("not read")
        set(value) {
            style = style.copy(stroke = all(requireNotNull(value)))
        }
    override var lineWidth: Double
        get() = style.width
        set(value) {
            if (value > 0) style = style.copy(width = value)
        }
    override var lineCap: String
        get() = style.cap
        set(value) {
            style = style.copy(cap = value)
        }
    override var lineJoin: String
        get() = style.join
        set(value) {
            style = style.copy(join = value)
        }
    override var lineDashOffset: Double
        get() = style.dashAt
        set(value) {
            style = style.copy(dashAt = value)
        }
    override var globalAlpha: Double
        get() = style.alpha
        set(value) {
            if (value in 0.0..1.0) style = style.copy(alpha = value)
        }
    override var fontSize: Double
        get() = style.size
        set(value) {
            style = style.copy(size = value)
        }
    override var textAlign: String
        get() = style.align
        set(value) {
            style = style.copy(align = value)
        }
    override var isAtop: Boolean
        get() = style.isAtop
        set(value) {
            style = style.copy(isAtop = value)
        }

    override fun save() {
        stack += style
    }

    override fun restore() {
        stack.removeLastOrNull()?.let { style = it }
    }

    private fun transform(a: Double, b: Double, c: Double, d: Double, e: Double, f: Double) {
        val m = style.m
        style = style.copy(
            m = listOf(
                m[0] * a + m[2] * b, m[1] * a + m[3] * b, m[0] * c + m[2] * d, m[1] * c + m[3] * d,
                m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5],
            ),
        )
    }

    override fun translate(x: Double, y: Double) = transform(1.0, 0.0, 0.0, 1.0, x, y)
    override fun rotate(angle: Double) = transform(cos(angle), sin(angle), -sin(angle), cos(angle), 0.0, 0.0)
    override fun scale(x: Double, y: Double) = transform(x, 0.0, 0.0, y, 0.0, 0.0)
    override fun setTransform(a: Double, b: Double, c: Double, d: Double, e: Double, f: Double) {
        style = style.copy(m = listOf(a, b, c, d, e, f))
    }

    override fun beginPath() {
        path = mutableListOf()
    }

    private fun add(vararg step: Any) {
        path.addAll(step)
    }

    override fun closePath() = add("Z")
    override fun moveTo(x: Double, y: Double) = add("M", x, y)
    override fun lineTo(x: Double, y: Double) = add("L", x, y)
    override fun quadraticCurveTo(x1: Double, y1: Double, x: Double, y: Double) = add("Q", x1, y1, x, y)
    override fun bezierCurveTo(x1: Double, y1: Double, x2: Double, y2: Double, x: Double, y: Double) = add("C", x1, y1, x2, y2, x, y)
    override fun arc(x: Double, y: Double, radius: Double, from: Double, to: Double) = ellipse(x, y, radius, radius, 0.0, from, to)
    override fun ellipse(x: Double, y: Double, rx: Double, ry: Double, turn: Double, from: Double, to: Double) {
        require(rx >= 0 && ry >= 0) { "A browser refuses this radius: $rx, $ry" }
        add("E", x, y, rx, ry, turn, from, to)
    }

    override fun roundRect(x: Double, y: Double, width: Double, height: Double, radius: Double) = add("R", x, y, width, height, radius)

    private fun write(what: String, vararg rest: Any) =
        out(listOf(name, what, if (style.isAtop) "source-atop" else "source-over", style.alpha) + style.m + rest.flatMap { if (it is List<*>) it.map { x -> x!! } else listOf(it) })

    private fun all(it: Gradient) =
        listOf("gradient") + listOfNotNull(it.x0, it.y0, it.r0, it.x1, it.y1, it.r1) + it.stops.flatMap { (at, color) -> listOf(at, color) }

    private fun line() = style.stroke + listOf(style.width, style.cap, style.join, style.dashAt) + style.dash

    override fun fill() = write("fill", style.fill, path)
    override fun stroke() = write("stroke", line(), path)
    override fun clip() = write("clip", path)
    override fun fillRect(x: Double, y: Double, width: Double, height: Double) = write("fillRect", style.fill, x, y, width, height)
    override fun strokeRect(x: Double, y: Double, width: Double, height: Double) = write("strokeRect", line(), x, y, width, height)
    override fun setLineDash(vararg dash: Double) {
        style = style.copy(dash = dash.toList())
    }

    override fun measureText(text: String) = text.length * style.size * 0.6
    override fun fillText(text: String, x: Double, y: Double) = write("fillText", style.fill, style.size, style.align, text, x, y)
    override fun strokeText(text: String, x: Double, y: Double) = write("strokeText", line(), style.size, style.align, text, x, y)
    override fun drawImage(picture: Picture, x: Double, y: Double, width: Double, height: Double) =
        write("drawImage", (picture as Named).name, x, y, width, height)

    override fun drawImage(
        picture: Picture, fromX: Double, fromY: Double, fromWidth: Double, fromHeight: Double, x: Double, y: Double, width: Double, height: Double,
    ) = write("drawImage", (picture as Named).name, fromX, fromY, fromWidth, fromHeight, x, y, width, height)
}

internal open class Named(val name: String, override var width: Double = 800.0, override var height: Double = 800.0) : Picture {
    override val ok = true

    /** An egg shape in the middle, as in play-battle.mjs. */
    override val solid = BooleanArray(10000) { hypot(it % 100 - 50.0, it / 100 - 50.0) < 42 }
}

/** @param told what is painted on a still, which happens only once */
internal class RecordingArt(private val told: (List<Any>) -> Unit = {}, private val out: (List<Any>) -> Unit) : Art {
    private val names = ArrayDeque(listOf("sv", "c1", "c2", "c3"))
    private var stills = 0

    override fun picture(file: String) = Named(file)
    override fun web(url: String) = Named("web")
    override fun sheet(looks: List<String>) = Named("sheet")
    override fun golden(picture: Picture) = Named("golden ${(picture as Named).name}")
    override fun layer(): Layer = names.removeFirstOrNull()?.let { layer(it, out) } ?: layer("still ${stills++}", told)

    private fun layer(name: String, out: (List<Any>) -> Unit): Layer = object : Named(name, 0.0, 0.0), Layer {
        override val pen = RecordingPen(name, out)
        override fun clear(width: Double, height: Double) {
            this.width = width
            this.height = height
            pen.fresh()
        }
    }
}
