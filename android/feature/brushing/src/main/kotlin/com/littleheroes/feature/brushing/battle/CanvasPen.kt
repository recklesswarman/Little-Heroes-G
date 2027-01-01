package com.littleheroes.feature.brushing.battle

import android.graphics.Bitmap
import android.graphics.BlendMode
import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.RenderNode
import android.graphics.Shader
import android.graphics.Typeface
import androidx.core.graphics.createBitmap
import androidx.core.graphics.withClip
import androidx.core.graphics.withRotation
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin

/** A [Pen] that draws on an Android canvas. */
internal class CanvasPen(private val typeface: Typeface?) : Pen {
    private var canvas = Canvas()
    private var styles = Styles()
    private val kept = ArrayDeque<Kept>()

    private data class Styles(
        var fill: Long = BLACK, var fillGradient: Gradient? = null, var stroke: Long = BLACK, var strokeGradient: Gradient? = null, var width: Float = 1f,
        var cap: Paint.Cap = Paint.Cap.BUTT, var join: Paint.Join = Paint.Join.MITER, var dash: FloatArray? = null, var dashAt: Float = 0f,
        var alpha: Double = 1.0, var size: Float = 10f, var align: Paint.Align = Paint.Align.LEFT, var isAtop: Boolean = false,
    )

    private class Kept(val styles: Styles, val place: Place, val count: Int)

    /** The moves so far, on top of where [start] found the canvas. */
    private var place = Place.START

    // A path belongs to the place it was begun in, whatever moves after that.
    private val path = Path()
    private var pathPlace = Place.START
    private var isEmpty = true

    // Most of the battle is whole circles, ovals and boxes. The graphics chip draws those by itself, far faster than a
    // path. So a shape waits here, and only becomes part of a path when more is added to it.
    private var shape = Shape.None
    private val shapeBox = RectF()

    /** How far an oval is turned, in degrees, or how round the corners of a box are. */
    private var shapeTurn = 0f

    private enum class Shape { None, Oval, Box }

    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeMiter = 10f
    }
    private val picturePaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val from = Rect()
    private val to = RectF()
    private val oval = RectF()

    /** Draws on [canvas] from now on, as with a new pen. Moves come on top of the ones it has. */
    fun start(canvas: Canvas) {
        this.canvas = canvas
        styles = Styles()
        kept.clear()
        place = Place.START
        beginPath()
        canvas.save()
    }

    fun end() {
        while (kept.isNotEmpty()) restore()
        canvas.restore()
    }

    override var fillStyle: Long
        get() = styles.fill
        set(value) {
            styles.fill = value
            styles.fillGradient = null
        }
    override var fillGradient: Gradient?
        get() = styles.fillGradient
        set(value) {
            styles.fillGradient = value
        }
    override var strokeStyle: Long
        get() = styles.stroke
        set(value) {
            styles.stroke = value
            styles.strokeGradient = null
        }
    override var strokeGradient: Gradient?
        get() = styles.strokeGradient
        set(value) {
            styles.strokeGradient = value
        }
    override var lineWidth: Double
        get() = styles.width.toDouble()
        set(value) {
            if (value > 0) styles.width = value.toFloat()
        }
    override var lineCap: String
        get() = styles.cap.name.lowercase()
        set(value) {
            styles.cap = when (value) {
                "round" -> Paint.Cap.ROUND
                "square" -> Paint.Cap.SQUARE
                else -> Paint.Cap.BUTT
            }
        }
    override var lineJoin: String
        get() = styles.join.name.lowercase()
        set(value) {
            styles.join = when (value) {
                "round" -> Paint.Join.ROUND
                "bevel" -> Paint.Join.BEVEL
                else -> Paint.Join.MITER
            }
        }
    override var lineDashOffset: Double
        get() = styles.dashAt.toDouble()
        set(value) {
            styles.dashAt = value.toFloat()
        }
    override var globalAlpha: Double
        get() = styles.alpha
        set(value) {
            if (value in 0.0..1.0) styles.alpha = value
        }
    override var fontSize: Double
        get() = styles.size.toDouble()
        set(value) {
            styles.size = value.toFloat()
        }
    override var textAlign: String
        get() = styles.align.name.lowercase()
        set(value) {
            styles.align = when (value) {
                "center" -> Paint.Align.CENTER
                "right" -> Paint.Align.RIGHT
                else -> Paint.Align.LEFT
            }
        }
    override var isAtop: Boolean
        get() = styles.isAtop
        set(value) {
            styles.isAtop = value
        }

    override fun save() {
        kept += Kept(styles.copy(), place, canvas.save())
    }

    override fun restore() {
        val last = kept.removeLastOrNull() ?: return
        canvas.restoreToCount(last.count)
        styles = last.styles
        place = last.place
    }

    override fun translate(x: Double, y: Double) {
        place = place.then(Place(e = x, f = y))
        canvas.translate(x.toFloat(), y.toFloat())
    }

    override fun rotate(angle: Double) {
        place = place.then(Place(cos(angle), sin(angle), -sin(angle), cos(angle)))
        canvas.rotate(angle.degrees())
    }

    override fun scale(x: Double, y: Double) {
        place = place.then(Place(a = x, d = y))
        canvas.scale(x.toFloat(), y.toFloat())
    }

    override fun setTransform(a: Double, b: Double, c: Double, d: Double, e: Double, f: Double) {
        val wanted = Place(a, b, c, d, e, f)
        // A picture squeezed to nothing can't be undone, and nothing of it shows.
        place.back()?.let { canvas.concat(it.matrix()) }
        canvas.concat(wanted.matrix())
        place = wanted
    }

    override fun beginPath() {
        path.rewind()
        shape = Shape.None
        isEmpty = true
    }

    /** Adds to the path from the place of now, though the path may have been begun in another. */
    private inline fun add(step: Path.() -> Unit) {
        settle()
        if (isEmpty) pathPlace = place
        if (pathPlace == place) {
            path.step()
        } else {
            pathPlace.back()?.let { path.addPath(Path().apply(step), it.then(place).matrix()) }
        }
        isEmpty = false
    }

    /** Keeps a [shape] that is the whole path so far. */
    private fun only(shape: Shape, x: Double, y: Double, width: Double, height: Double, turn: Float) {
        this.shape = shape
        shapeBox.set(x.toFloat(), y.toFloat(), (x + width).toFloat(), (y + height).toFloat())
        shapeTurn = turn
        pathPlace = place
        isEmpty = false
    }

    /** More comes after the shape, so it has to be part of a path after all. */
    private fun settle() {
        when (shape) {
            Shape.None -> return
            Shape.Oval -> path.turnedOval()
            Shape.Box -> path.box()
        }
        shape = Shape.None
    }

    private fun Path.turnedOval() {
        around(shapeBox, 0.0, FULL, true)
        if (shapeTurn != 0f) transform(Matrix().apply { setRotate(shapeTurn, shapeBox.centerX(), shapeBox.centerY()) })
    }

    private fun Path.box() {
        addRoundRect(shapeBox, shapeTurn, shapeTurn, Path.Direction.CW)
        moveTo(shapeBox.left, shapeBox.top)
    }

    override fun closePath() {
        // A whole shape is closed as it is.
        if (!isEmpty && shape == Shape.None) path.close()
    }

    override fun moveTo(x: Double, y: Double) = add { moveTo(x.toFloat(), y.toFloat()) }
    override fun lineTo(x: Double, y: Double) = if (isEmpty) moveTo(x, y) else add { lineTo(x.toFloat(), y.toFloat()) }

    override fun quadraticCurveTo(x1: Double, y1: Double, x: Double, y: Double) {
        if (isEmpty) moveTo(x1, y1)
        add { quadTo(x1.toFloat(), y1.toFloat(), x.toFloat(), y.toFloat()) }
    }

    override fun bezierCurveTo(x1: Double, y1: Double, x2: Double, y2: Double, x: Double, y: Double) {
        if (isEmpty) moveTo(x1, y1)
        add { cubicTo(x1.toFloat(), y1.toFloat(), x2.toFloat(), y2.toFloat(), x.toFloat(), y.toFloat()) }
    }

    override fun arc(x: Double, y: Double, radius: Double, from: Double, to: Double) = ellipse(x, y, radius, radius, 0.0, from, to)

    override fun ellipse(x: Double, y: Double, rx: Double, ry: Double, turn: Double, from: Double, to: Double) {
        val sweep = if (to - from >= FULL) FULL else (to - from).mod(FULL)
        if (isEmpty && sweep > NEARLY_FULL) return only(Shape.Oval, x - rx, y - ry, rx * 2, ry * 2, if (rx == ry) 0f else turn.degrees())
        val isFirst = isEmpty
        add {
            oval.set((x - rx).toFloat(), (y - ry).toFloat(), (x + rx).toFloat(), (y + ry).toFloat())
            if (turn == 0.0) {
                around(oval, from, sweep, isFirst)
            } else {
                val turned = Path().apply { around(oval, from, sweep, true) }
                turned.transform(Matrix().apply { setRotate(turn.degrees(), x.toFloat(), y.toFloat()) })
                addPath(turned)
            }
        }
    }

    /** As the web does, this joins on to what the path has with a straight line. */
    private fun Path.around(box: RectF, from: Double, sweep: Double, isFirst: Boolean) {
        // Android draws nothing for a whole turn at once.
        arcTo(box, from.degrees(), (sweep / 2).degrees(), isFirst)
        arcTo(box, (from + sweep / 2).degrees(), (sweep / 2).degrees(), false)
    }

    override fun roundRect(x: Double, y: Double, width: Double, height: Double, radius: Double) {
        val round = min(radius, min(width, height) / 2).coerceAtLeast(0.0).toFloat()
        if (isEmpty && width > 0 && height > 0) return only(Shape.Box, x, y, width, height, round)
        add {
            addRoundRect(x.toFloat(), y.toFloat(), (x + width).toFloat(), (y + height).toFloat(), round, round, Path.Direction.CW)
            moveTo(x.toFloat(), y.toFloat())
        }
    }

    /** The path as the place of now sees it. */
    private fun placed(): Path? {
        if (isEmpty) return null
        settle()
        if (pathPlace == place) return path
        val back = place.back() ?: return null
        return Path().also { path.transform(back.then(pathPlace).matrix(), it) }
    }

    /** Draws a whole shape without a path. False when it takes one. */
    private fun drewShape(paint: Paint): Boolean {
        if (shape == Shape.None || pathPlace != place || paint.pathEffect != null) return false
        when {
            shape == Shape.Box -> canvas.drawRoundRect(shapeBox, shapeTurn, shapeTurn, paint)
            shapeTurn == 0f -> canvas.drawOval(shapeBox, paint)
            // The colors of a gradient don't turn with the oval.
            paint.shader != null -> return false
            else -> canvas.withRotation(shapeTurn, shapeBox.centerX(), shapeBox.centerY()) { drawOval(shapeBox, paint) }
        }
        return true
    }

    private fun draw(paint: Paint) {
        if (!drewShape(paint)) placed()?.let { canvas.drawPath(it, paint) }
    }

    override fun fill() = draw(filled())

    override fun stroke() = draw(lined())

    override fun clip() {
        placed()?.let(canvas::clipPath)
    }

    override fun fillRect(x: Double, y: Double, width: Double, height: Double) =
        canvas.drawRect(x.toFloat(), y.toFloat(), (x + width).toFloat(), (y + height).toFloat(), filled())

    override fun strokeRect(x: Double, y: Double, width: Double, height: Double) =
        canvas.drawRect(x.toFloat(), y.toFloat(), (x + width).toFloat(), (y + height).toFloat(), lined())

    override fun setLineDash(vararg dash: Double) {
        styles.dash = if (dash.isEmpty()) null else FloatArray(dash.size) { dash[it].toFloat() }
    }

    private fun filled(paint: Paint = fillPaint) = paint.colored(styles.fill, styles.fillGradient)

    private fun lined(): Paint = linePaint.colored(styles.stroke, styles.strokeGradient).apply {
        strokeWidth = styles.width
        strokeCap = styles.cap
        strokeJoin = styles.join
        pathEffect = styles.dash?.let { DashPathEffect(it, styles.dashAt) }
    }

    private fun Paint.colored(color: Long, gradient: Gradient?): Paint {
        shader = gradient?.shader()
        this.color = if (gradient == null) color.toInt() else BLACK.toInt()
        alpha = (alpha * styles.alpha + 0.5).toInt()
        blendMode = if (styles.isAtop) BlendMode.SRC_ATOP else null
        return this
    }

    private fun Gradient.shader(): Shader {
        val colors = LongArray(stops.size) { android.graphics.Color.pack(stops[it].second.toInt()) }
        val at = FloatArray(stops.size) { stops[it].first.toFloat() }
        return if (r0 == null || r1 == null) {
            LinearGradient(x0.toFloat(), y0.toFloat(), x1.toFloat(), y1.toFloat(), colors, at, Shader.TileMode.CLAMP)
        } else {
            RadialGradient(x0.toFloat(), y0.toFloat(), r0.toFloat(), x1.toFloat(), y1.toFloat(), r1.toFloat(), colors, at, Shader.TileMode.CLAMP)
        }
    }

    private fun Paint.lettered(): Paint {
        typeface = this@CanvasPen.typeface
        textSize = styles.size
        textAlign = styles.align
        return this
    }

    override fun measureText(text: String) = fillPaint.lettered().measureText(text).toDouble()
    override fun fillText(text: String, x: Double, y: Double) = canvas.drawText(text, x.toFloat(), y.toFloat(), filled().lettered())
    override fun strokeText(text: String, x: Double, y: Double) = canvas.drawText(text, x.toFloat(), y.toFloat(), lined().lettered())

    override fun drawImage(picture: Picture, x: Double, y: Double, width: Double, height: Double) =
        drawImage(picture, 0.0, 0.0, picture.width, picture.height, x, y, width, height)

    override fun drawImage(
        picture: Picture, fromX: Double, fromY: Double, fromWidth: Double, fromHeight: Double, x: Double, y: Double, width: Double, height: Double,
    ) {
        if (picture is MovingLayer && picture.isOnChip) return picture.drawOn(canvas, fromX, fromY, fromWidth, fromHeight, x, y, width, height, styles.alpha)
        val bitmap = (if (picture is MovingLayer) picture.inMemory else picture as BitmapPicture).bitmap ?: return
        // Android cuts out whole points only. The rest is made up for by moving the edges.
        val scale = bitmap.width / picture.width
        val left = kotlin.math.floor(fromX * scale)
        val top = kotlin.math.floor(fromY * scale)
        val right = min(kotlin.math.ceil((fromX + fromWidth) * scale), bitmap.width.toDouble())
        val bottom = min(kotlin.math.ceil((fromY + fromHeight) * scale), bitmap.height.toDouble())
        if (right <= left || bottom <= top) return
        from.set(left.toInt(), top.toInt(), right.toInt(), bottom.toInt())
        val wide = width / (fromWidth * scale)
        val high = height / (fromHeight * scale)
        to.set(
            (x + (left - fromX * scale) * wide).toFloat(), (y + (top - fromY * scale) * high).toFloat(),
            (x + (right - fromX * scale) * wide).toFloat(), (y + (bottom - fromY * scale) * high).toFloat(),
        )
        picturePaint.alpha = (styles.alpha * 255 + 0.5).toInt()
        picturePaint.blendMode = if (styles.isAtop) BlendMode.SRC_ATOP else null
        canvas.drawBitmap(bitmap, from, to, picturePaint)
    }

    private companion object {
        const val BLACK = 0xFF000000
        const val FULL = 2 * PI

        /** The web's engine writes a whole turn as 6.28 or 6.2832. */
        const val NEARLY_FULL = 6.27
        fun Double.degrees() = Math.toDegrees(this).toFloat()
    }
}

/** Moves, turns and stretches, as the six numbers of a web canvas. Android's own [Matrix] costs a call out of Kotlin each time. */
private data class Place(val a: Double = 1.0, val b: Double = 0.0, val c: Double = 0.0, val d: Double = 1.0, val e: Double = 0.0, val f: Double = 0.0) {
    /** This one, and [next] inside it. */
    fun then(next: Place) = Place(
        a * next.a + c * next.b, b * next.a + d * next.b, a * next.c + c * next.d, b * next.c + d * next.d,
        a * next.e + c * next.f + e, b * next.e + d * next.f + f,
    )

    /** What undoes this one, or null when it squeezes everything to nothing. */
    fun back(): Place? {
        val size = a * d - b * c
        if (abs(size) < 1e-12) return null
        return Place(d / size, -b / size, -c / size, a / size, (c * f - d * e) / size, (b * e - a * f) / size)
    }

    fun matrix() = Matrix().apply {
        setValues(floatArrayOf(a.toFloat(), c.toFloat(), e.toFloat(), b.toFloat(), d.toFloat(), f.toFloat(), 0f, 0f, 1f))
    }

    companion object {
        val START = Place()
    }
}

/** A picture of which every point is in memory, ready to be drawn in parts. */
internal open class BitmapPicture(bitmap: Bitmap? = null, private val size: Double? = null) : Picture {
    var bitmap = bitmap
        protected set
    override val ok get() = bitmap != null
    override val width get() = size ?: bitmap?.width?.toDouble() ?: 0.0
    override val height get() = size ?: bitmap?.height?.toDouble() ?: 0.0

    override val solid: BooleanArray? by lazy(LazyThreadSafetyMode.NONE) {
        this.bitmap?.let { all ->
            val small = createBitmap(100, 100)
            Canvas(small).drawBitmap(all, Rect(0, 0, all.width / 2, all.height / 2), Rect(0, 0, 100, 100), Paint(Paint.FILTER_BITMAP_FLAG))
            val points = IntArray(10000).also { small.getPixels(it, 0, 100, 0, 0, 100, 100) }
            BooleanArray(10000) { points[it] ushr 24 > 200 }
        }
    }
}

/** @param sharpness points of the bitmap for each point of the picture */
internal class BitmapLayer(typeface: Typeface?, private val sharpness: Float = 1f) : BitmapPicture(), Layer {
    override val pen = CanvasPen(typeface)
    private var canvas: Canvas? = null
    override var width = 0.0
        private set
    override var height = 0.0
        private set

    override fun clear(width: Double, height: Double) {
        val wide = (width * sharpness).toInt()
        val high = (height * sharpness).toInt()
        canvas?.let { pen.end() }
        val sheet = bitmap?.takeIf { it.width == wide && it.height == high }?.also { it.eraseColor(0) } ?: createBitmap(wide, high)
        bitmap = sheet
        this.width = width
        this.height = height
        canvas = Canvas(sheet).also {
            it.scale(sharpness, sharpness)
            pen.start(it)
        }
    }
}

/**
 * A layer that is drawn anew in every frame. Where the graphics chip draws the stage it is only written
 * down here, and the chip paints it: drawing it in memory took most of each frame, and then the whole
 * picture still had to be sent to the chip. A picture of a page in a test has no chip, and gets it from memory.
 */
internal class MovingLayer(typeface: Typeface?, private val hasChip: () -> Boolean) : Layer {
    val inMemory = BitmapLayer(typeface)
    private val node = RenderNode("battle").apply { setUseCompositingLayer(true, null) }
    private val chipPen = CanvasPen(typeface)
    private var isWriting = false

    /** Where it was drawn last. */
    var isOnChip = false
        private set

    override val pen: Pen get() = if (isOnChip) chipPen else inMemory.pen
    override val ok get() = isOnChip || inMemory.ok
    override val solid: BooleanArray? = null
    override var width = 0.0
        private set
    override var height = 0.0
        private set

    override fun clear(width: Double, height: Double) {
        finish()
        this.width = width
        this.height = height
        isOnChip = hasChip()
        if (!isOnChip) return inMemory.clear(width, height)
        node.setPosition(0, 0, width.toInt(), height.toInt())
        chipPen.start(node.beginRecording())
        isWriting = true
    }

    private fun finish() {
        if (!isWriting) return
        isWriting = false
        chipPen.end()
        node.endRecording()
    }

    /** One part of it, stretched, as [CanvasPen.drawImage]. */
    fun drawOn(
        canvas: Canvas, fromX: Double, fromY: Double, fromWidth: Double, fromHeight: Double, x: Double, y: Double, width: Double, height: Double, alpha: Double,
    ) {
        finish()
        if (alpha <= 0 || fromWidth <= 0 || fromHeight <= 0) return
        val (wider, higher) = (width / fromWidth).toFloat() to (height / fromHeight).toFloat()
        canvas.withClip(x.toFloat(), y.toFloat(), (x + width).toFloat(), (y + height).toFloat()) {
            if (alpha < 1) saveLayerAlpha(null, (alpha * 255 + 0.5).toInt())
            translate(x.toFloat(), y.toFloat())
            scale(wider, higher)
            translate(-fromX.toFloat(), -fromY.toFloat())
            drawRenderNode(node)
        }
    }
}

/** The villain in shiny gold. */
internal fun golden(plain: Bitmap): Bitmap {
    val gold = createBitmap(plain.width, plain.height)
    val canvas = Canvas(gold)
    val high = plain.height.toFloat()
    canvas.drawBitmap(plain, 0f, 0f, null)
    fun wash(mode: BlendMode, color: Long, shader: Shader? = null) = canvas.drawPaint(
        Paint().apply {
            this.color = color.toInt()
            this.shader = shader
            blendMode = mode
        },
    )
    val at = FloatArray(12) { it / 3 * 0.25f + floatArrayOf(0f, 0.13f, 0.24f)[it % 3] }
    val colors = LongArray(12) { android.graphics.Color.pack(longArrayOf(0xFFFFF0A0, 0xFFFFC020, 0xFFFF9D00)[it % 3].toInt()) }
    wash(BlendMode.COLOR, 0xFF000000, LinearGradient(0f, 0f, 0f, high, colors, at, Shader.TileMode.CLAMP))
    wash(BlendMode.OVERLAY, 0x8CFFD646)
    wash(BlendMode.SCREEN, 0x80965400)
    canvas.drawBitmap(plain, 0f, 0f, Paint().apply { blendMode = BlendMode.DST_IN })
    return gold
}
