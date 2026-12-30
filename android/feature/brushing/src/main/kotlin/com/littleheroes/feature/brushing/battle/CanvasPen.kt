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
import kotlin.math.PI
import kotlin.math.min

/** A [Pen] that draws on an Android canvas. */
internal class CanvasPen(private val typeface: Typeface?) : Pen {
    private var canvas = Canvas()
    private var styles = Styles()
    private val kept = ArrayDeque<Kept>()

    private data class Styles(
        val fill: Long = BLACK, val fillGradient: Gradient? = null, val stroke: Long = BLACK, val strokeGradient: Gradient? = null, val width: Float = 1f,
        val cap: Paint.Cap = Paint.Cap.BUTT, val join: Paint.Join = Paint.Join.MITER, val dash: FloatArray? = null, val dashAt: Float = 0f,
        val alpha: Double = 1.0, val size: Float = 10f, val align: Paint.Align = Paint.Align.LEFT, val isAtop: Boolean = false,
    )

    private class Kept(val styles: Styles, val matrix: Matrix, val count: Int)

    /** The moves so far, on top of where [start] found the canvas. */
    private var matrix = Matrix()

    // A path belongs to the matrix it was begun with, whatever moves after that.
    private val path = Path()
    private var pathMatrix = Matrix()
    private var isEmpty = true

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
        matrix = Matrix()
        path.rewind()
        isEmpty = true
        canvas.save()
    }

    fun end() {
        while (kept.isNotEmpty()) restore()
        canvas.restore()
    }

    override var fillStyle: Long
        get() = styles.fill
        set(value) {
            styles = styles.copy(fill = value, fillGradient = null)
        }
    override var fillGradient: Gradient?
        get() = styles.fillGradient
        set(value) {
            styles = styles.copy(fillGradient = value)
        }
    override var strokeStyle: Long
        get() = styles.stroke
        set(value) {
            styles = styles.copy(stroke = value, strokeGradient = null)
        }
    override var strokeGradient: Gradient?
        get() = styles.strokeGradient
        set(value) {
            styles = styles.copy(strokeGradient = value)
        }
    override var lineWidth: Double
        get() = styles.width.toDouble()
        set(value) {
            if (value > 0) styles = styles.copy(width = value.toFloat())
        }
    override var lineCap: String
        get() = styles.cap.name.lowercase()
        set(value) {
            styles = styles.copy(cap = Paint.Cap.valueOf(value.uppercase()))
        }
    override var lineJoin: String
        get() = styles.join.name.lowercase()
        set(value) {
            styles = styles.copy(join = Paint.Join.valueOf(value.uppercase()))
        }
    override var lineDashOffset: Double
        get() = styles.dashAt.toDouble()
        set(value) {
            styles = styles.copy(dashAt = value.toFloat())
        }
    override var globalAlpha: Double
        get() = styles.alpha
        set(value) {
            if (value in 0.0..1.0) styles = styles.copy(alpha = value)
        }
    override var fontSize: Double
        get() = styles.size.toDouble()
        set(value) {
            styles = styles.copy(size = value.toFloat())
        }
    override var textAlign: String
        get() = styles.align.name.lowercase()
        set(value) {
            styles = styles.copy(align = Paint.Align.valueOf(value.uppercase()))
        }
    override var isAtop: Boolean
        get() = styles.isAtop
        set(value) {
            styles = styles.copy(isAtop = value)
        }

    override fun save() {
        kept += Kept(styles, Matrix(matrix), canvas.save())
    }

    override fun restore() {
        val last = kept.removeLastOrNull() ?: return
        canvas.restoreToCount(last.count)
        styles = last.styles
        matrix = last.matrix
    }

    private fun move(change: Matrix) {
        matrix = Matrix(matrix).apply { preConcat(change) }
        canvas.concat(change)
    }

    override fun translate(x: Double, y: Double) = move(Matrix().apply { setTranslate(x.toFloat(), y.toFloat()) })
    override fun rotate(angle: Double) = move(Matrix().apply { setRotate(angle.degrees()) })
    override fun scale(x: Double, y: Double) = move(Matrix().apply { setScale(x.toFloat(), y.toFloat()) })

    override fun setTransform(a: Double, b: Double, c: Double, d: Double, e: Double, f: Double) {
        val wanted = Matrix().apply {
            setValues(floatArrayOf(a.toFloat(), c.toFloat(), e.toFloat(), b.toFloat(), d.toFloat(), f.toFloat(), 0f, 0f, 1f))
        }
        val back = Matrix()
        // A picture squeezed to nothing can't be undone, and nothing of it shows.
        if (matrix.invert(back)) canvas.concat(back)
        canvas.concat(wanted)
        matrix = wanted
    }

    override fun beginPath() {
        path.rewind()
        isEmpty = true
    }

    /** Adds to the path with the matrix of now, though the path may have been begun with another. */
    private inline fun add(step: Path.() -> Unit) {
        if (isEmpty) pathMatrix = matrix
        if (pathMatrix === matrix || pathMatrix == matrix) {
            path.step()
        } else {
            val back = Matrix()
            if (pathMatrix.invert(back)) {
                back.preConcat(matrix)
                path.addPath(Path().apply(step), back)
            }
        }
        isEmpty = false
    }

    override fun closePath() {
        if (!isEmpty) path.close()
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
        val isFirst = isEmpty
        val sweep = if (to - from >= FULL) FULL else (to - from).mod(FULL)
        add {
            if (turn == 0.0) {
                around(x, y, rx, ry, from, sweep, isFirst)
            } else {
                val turned = Path().apply { around(x, y, rx, ry, from, sweep, true) }
                turned.transform(Matrix().apply { setRotate(turn.degrees(), x.toFloat(), y.toFloat()) })
                addPath(turned)
            }
        }
    }

    /** As the web does, this joins on to what the path has with a straight line. */
    private fun Path.around(x: Double, y: Double, rx: Double, ry: Double, from: Double, sweep: Double, isFirst: Boolean) {
        oval.set((x - rx).toFloat(), (y - ry).toFloat(), (x + rx).toFloat(), (y + ry).toFloat())
        // Android draws nothing for a whole turn at once.
        arcTo(oval, from.degrees(), (sweep / 2).degrees(), isFirst)
        arcTo(oval, (from + sweep / 2).degrees(), (sweep / 2).degrees(), false)
    }

    override fun roundRect(x: Double, y: Double, width: Double, height: Double, radius: Double) {
        val round = min(radius, min(width, height) / 2).coerceAtLeast(0.0).toFloat()
        add {
            addRoundRect(x.toFloat(), y.toFloat(), (x + width).toFloat(), (y + height).toFloat(), round, round, Path.Direction.CW)
            moveTo(x.toFloat(), y.toFloat())
        }
    }

    /** The path as the matrix of now sees it. */
    private fun placed(): Path? {
        if (isEmpty) return null
        if (pathMatrix === matrix || pathMatrix == matrix) return path
        val back = Matrix()
        if (!matrix.invert(back)) return null
        back.preConcat(pathMatrix)
        return Path().also { path.transform(back, it) }
    }

    override fun fill() {
        placed()?.let { canvas.drawPath(it, filled()) }
    }

    override fun stroke() {
        placed()?.let { canvas.drawPath(it, lined()) }
    }

    override fun clip() {
        placed()?.let(canvas::clipPath)
    }

    override fun fillRect(x: Double, y: Double, width: Double, height: Double) =
        canvas.drawRect(x.toFloat(), y.toFloat(), (x + width).toFloat(), (y + height).toFloat(), filled())

    override fun strokeRect(x: Double, y: Double, width: Double, height: Double) =
        canvas.drawRect(x.toFloat(), y.toFloat(), (x + width).toFloat(), (y + height).toFloat(), lined())

    override fun setLineDash(vararg dash: Double) {
        styles = styles.copy(dash = if (dash.isEmpty()) null else FloatArray(dash.size) { dash[it].toFloat() })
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
        fun Double.degrees() = Math.toDegrees(this).toFloat()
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
