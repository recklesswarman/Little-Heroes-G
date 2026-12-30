package com.littleheroes.feature.brushing.battle

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.RectF
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import kotlin.random.Random

/** Writes down every see-through thing that is painted over the middle warrior's face. */
private class LogPen(private val pen: Pen, val out: StringBuilder, val face: () -> RectF) : Pen by pen {
    private var m = Matrix()
    private val kept = ArrayDeque<Matrix>()
    private val box = RectF()
    private var has = false

    private fun add(x: Double, y: Double) {
        val p = floatArrayOf(x.toFloat(), y.toFloat()).also { m.mapPoints(it) }
        if (!has) box.set(p[0], p[1], p[0], p[1]) else { box.left = minOf(box.left, p[0]); box.right = maxOf(box.right, p[0]); box.top = minOf(box.top, p[1]); box.bottom = maxOf(box.bottom, p[1]) }
        has = true
    }

    override fun save() { kept.addLast(Matrix(m)); pen.save() }
    override fun restore() { kept.removeLastOrNull()?.let { m = it }; pen.restore() }
    override fun translate(x: Double, y: Double) { m.preTranslate(x.toFloat(), y.toFloat()); pen.translate(x, y) }
    override fun scale(x: Double, y: Double) { m.preScale(x.toFloat(), y.toFloat()); pen.scale(x, y) }
    override fun rotate(angle: Double) { m.preRotate(Math.toDegrees(angle).toFloat()); pen.rotate(angle) }
    override fun setTransform(a: Double, b: Double, c: Double, d: Double, e: Double, f: Double) {
        m.setValues(floatArrayOf(a.toFloat(), c.toFloat(), e.toFloat(), b.toFloat(), d.toFloat(), f.toFloat(), 0f, 0f, 1f)); pen.setTransform(a, b, c, d, e, f)
    }
    override fun beginPath() { has = false; pen.beginPath() }
    override fun moveTo(x: Double, y: Double) { add(x, y); pen.moveTo(x, y) }
    override fun lineTo(x: Double, y: Double) { add(x, y); pen.lineTo(x, y) }
    override fun quadraticCurveTo(x1: Double, y1: Double, x: Double, y: Double) { add(x1, y1); add(x, y); pen.quadraticCurveTo(x1, y1, x, y) }
    override fun bezierCurveTo(x1: Double, y1: Double, x2: Double, y2: Double, x: Double, y: Double) { add(x1, y1); add(x2, y2); add(x, y); pen.bezierCurveTo(x1, y1, x2, y2, x, y) }
    override fun arc(x: Double, y: Double, radius: Double, from: Double, to: Double) { add(x - radius, y - radius); add(x + radius, y + radius); pen.arc(x, y, radius, from, to) }
    override fun ellipse(x: Double, y: Double, rx: Double, ry: Double, turn: Double, from: Double, to: Double) { add(x - rx, y - ry); add(x + rx, y + ry); pen.ellipse(x, y, rx, ry, turn, from, to) }
    override fun roundRect(x: Double, y: Double, width: Double, height: Double, radius: Double) { add(x, y); add(x + width, y + height); pen.roundRect(x, y, width, height, radius) }

    private fun note(op: String, color: Long, gradient: Gradient?, at: RectF) {
        val see = globalAlpha < 1.0 || (color ushr 24) < 0xFF || gradient != null
        if (see && RectF.intersects(at, face()) && at.width() < 600) {
            out.append("$op ${color.toString(16)} a=$globalAlpha g=${gradient != null} atop=$isAtop [${at.left.toInt()},${at.top.toInt()},${at.right.toInt()},${at.bottom.toInt()}]; ")
        }
    }
    private fun mapped(x: Double, y: Double, w: Double, h: Double) = RectF(x.toFloat(), y.toFloat(), (x + w).toFloat(), (y + h).toFloat()).also { m.mapRect(it) }

    override fun fill() { note("fill", fillStyle, fillGradient, box); pen.fill() }
    override fun stroke() { note("stroke", strokeStyle, strokeGradient, box); pen.stroke() }
    override fun fillRect(x: Double, y: Double, width: Double, height: Double) { note("fillRect", fillStyle, fillGradient, mapped(x, y, width, height)); pen.fillRect(x, y, width, height) }
    override fun fillText(text: String, x: Double, y: Double) { note("text '$text'", fillStyle, fillGradient, mapped(x - 100, y - fontSize, 200.0, fontSize)); pen.fillText(text, x, y) }
    override fun drawImage(picture: Picture, x: Double, y: Double, width: Double, height: Double) { note("image ${width.toInt()}x${height.toInt()}", 0x00000000, null, mapped(x, y, width, height)); pen.drawImage(picture, x, y, width, height) }
    override fun drawImage(picture: Picture, fromX: Double, fromY: Double, fromWidth: Double, fromHeight: Double, x: Double, y: Double, width: Double, height: Double) {
        note("part ${width.toInt()}x${height.toInt()}", 0x00000000, null, mapped(x, y, width, height)); pen.drawImage(picture, fromX, fromY, fromWidth, fromHeight, x, y, width, height)
    }
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w720dp-h900dp-xhdpi")
class TempBarTest {
    @Test
    fun bar() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val art = AssetArt(context, CoroutineScope(Dispatchers.Main))
        val chance = Random(7)
        val quiet = object : BattleSound {
            override fun play(bank: String, line: String, volume: Double, speed: Double): Voice? = null
            override fun prepare(bank: String) = Unit
            override fun speak(bank: String, text: String) = Unit
        }
        val engine = BattleEngine(art, quiet, calm = true, state = BattleState(view = "play", run = false), night = false, chance = chance::nextDouble)
        engine.fit(720.0, 620.0)
        engine.tick(0.05)
        val bitmap = Bitmap.createBitmap(720, 620, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val scale = (720 / engine.W).toFloat()
        canvas.scale(scale, scale)
        val out = StringBuilder("W=${engine.W} H=${engine.H} place=${engine.g.sur.place}; ")
        val real = CanvasPen(battleTypeface(context))
        real.start(canvas)
        repeat(8) { shadowOf(Looper.getMainLooper()).idle(); Thread.sleep(400) }
        val p = engine.tooth(2)
        engine.draw(LogPen(real, out) { RectF((p.x - 130).toFloat(), (p.y - 40).toFloat(), (p.x - 20).toFloat(), (p.y + 5).toFloat()) })
        real.end()
        File("build/screenshots").mkdirs()
        File("build/screenshots/bar-log.txt").writeText(out.toString().take(6000))
    }
}
