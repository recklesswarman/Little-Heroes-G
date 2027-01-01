@file:Suppress("LocalVariableName", "NAME_SHADOWING") // The names of the web's engine.

package com.littleheroes.feature.brushing.battle

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

private fun toothPaint(q: Pen, i: Int, mood: String, goo: Boolean) {
    val cap = i == 2
    val win = mood == "win"
    val sad = mood == "sad"
    fun path() {
        q.beginPath()
        q.moveTo(-42.0, -52.0)
        q.bezierCurveTo(-24.0, -66.0, -10.0, -54.0, 0.0, -52.0)
        q.bezierCurveTo(10.0, -54.0, 24.0, -66.0, 42.0, -52.0)
        q.bezierCurveTo(62.0, -34.0, 52.0, 4.0, 44.0, 26.0)
        q.bezierCurveTo(40.0, 50.0, 40.0, 78.0, 26.0, 78.0)
        q.bezierCurveTo(12.0, 78.0, 16.0, 44.0, 0.0, 42.0)
        q.bezierCurveTo(-16.0, 44.0, -12.0, 78.0, -26.0, 78.0)
        q.bezierCurveTo(-40.0, 78.0, -40.0, 50.0, -44.0, 26.0)
        q.bezierCurveTo(-52.0, 4.0, -62.0, -34.0, -42.0, -52.0)
        q.closePath()
    }
    path()
    q.lineWidth = 11.0
    q.strokeStyle = 0xFF0C1A26
    q.stroke()
    q.fillStyle = 0xFFFFFFFF
    q.fill()
    q.save()
    path()
    q.clip()
    q.fillStyle = 0xFFC9E3F2
    q.beginPath()
    q.ellipse(46.0, 20.0, 28.0, 90.0, 0.16, 0.0, 6.28)
    q.fill()
    if (goo) {
        q.fillStyle = 0xFFFF7DB8
        q.fillRect(-70.0, -70.0, 140.0, 42.0)
        for (k in 0 until 5) {
            q.beginPath()
            q.ellipse((-44 + k * 22).toDouble(), -30.0, 13.0, (22 + k % 3 * 13).toDouble(), 0.0, 0.0, 6.28)
            q.fill()
        }
    }
    q.restore()
    q.lineWidth = 7.0
    q.strokeStyle = 0xFF0C1A26
    if (cap) {
        q.fillStyle = 0xFFFFC83D
        q.beginPath()
        q.moveTo(-42.0, -52.0)
        q.lineTo(-48.0, -96.0)
        q.lineTo(-22.0, -74.0)
        q.lineTo(0.0, -108.0)
        q.lineTo(22.0, -74.0)
        q.lineTo(48.0, -96.0)
        q.lineTo(42.0, -52.0)
        q.quadraticCurveTo(0.0, -38.0, -42.0, -52.0)
        q.fill()
        q.stroke()
        q.fillStyle = 0xFFFF5A6E
        q.beginPath()
        q.arc(0.0, -66.0, 8.0, 0.0, 6.28)
        q.fill()
        q.stroke()
    } else {
        q.fillStyle = TC[i]
        q.beginPath()
        q.moveTo(-52.0, -38.0)
        q.bezierCurveTo(-54.0, -92.0, 54.0, -92.0, 52.0, -38.0)
        q.quadraticCurveTo(0.0, -56.0, -52.0, -38.0)
        q.fill()
        q.stroke()
        q.fillStyle = 0xFFFFFFFF
        q.beginPath()
        q.moveTo(0.0, -78.0)
        q.lineTo(7.0, -64.0)
        q.lineTo(0.0, -52.0)
        q.lineTo(-7.0, -64.0)
        q.fill()
    }
    val EY = -14
    q.strokeStyle = 0xFF0C1A26
    q.fillStyle = 0xFF0C1A26
    q.lineWidth = 6.0
    if (win) {
        for (x in listOf(-19, 19)) {
            q.beginPath()
            q.arc(x.toDouble(), (EY + 3).toDouble(), 9.0, 3.4, 6.02)
            q.stroke()
        }
    } else if (goo) {
        for (x in listOf(-19, 19)) {
            q.beginPath()
            q.moveTo((x - 7).toDouble(), (EY - 7).toDouble())
            q.lineTo((x + 7).toDouble(), (EY + 7).toDouble())
            q.moveTo((x + 7).toDouble(), (EY - 7).toDouble())
            q.lineTo((x - 7).toDouble(), (EY + 7).toDouble())
            q.stroke()
        }
    } else {
        for (x in listOf(-19, 19)) {
            q.beginPath()
            q.ellipse(x.toDouble(), EY.toDouble(), 9.0, (if (sad) 7 else 11).toDouble(), 0.0, 0.0, 6.28)
            q.fill()
        }
        q.fillStyle = 0xFFFFFFFF
        for (x in listOf(-22, 16)) {
            q.beginPath()
            q.arc(x.toDouble(), (EY - 4).toDouble(), 3.6, 0.0, 6.28)
            q.fill()
        }
        q.beginPath()
        if (sad) {
            q.moveTo(-32.0, (EY - 12).toDouble())
            q.lineTo(-12.0, (EY - 19).toDouble())
            q.moveTo(32.0, (EY - 12).toDouble())
            q.lineTo(12.0, (EY - 19).toDouble())
        } else {
            q.moveTo(-32.0, (EY - 20).toDouble())
            q.lineTo(-11.0, (EY - 11).toDouble())
            q.moveTo(32.0, (EY - 20).toDouble())
            q.lineTo(11.0, (EY - 11).toDouble())
        }
        q.stroke()
    }
    q.fillStyle = 0xFFFFA9BD
    for (x in listOf(-33, 33)) {
        q.beginPath()
        q.ellipse(x.toDouble(), (EY + 17).toDouble(), 7.0, 5.0, 0.0, 0.0, 6.28)
        q.fill()
    }
    q.beginPath()
    if (sad || goo) {
        q.arc(0.0, (EY + 34).toDouble(), 11.0, 3.6, 5.8)
    } else {
        q.arc(0.0, (EY + 14).toDouble(), 13.0, 0.1, 3.04)
        q.closePath()
        q.fillStyle = 0xFFE4456C
        q.fill()
    }
    q.stroke()
}

private fun brushPaint(q: Pen, i: Int) {
    q.lineWidth = 7.0
    q.strokeStyle = 0xFF0C1A26
    q.fillStyle = TC[i]
    q.beginPath()
    q.roundRect(-34.0, -13.0, 84.0, 26.0, 11.0)
    q.fill()
    q.stroke()
    q.fillStyle = 0xFFFFFFFF
    q.beginPath()
    q.roundRect(-20.0, -13.0, 14.0, 26.0, 2.0)
    q.fill()
    q.fillStyle = 0xFFE8F3FA
    q.beginPath()
    q.roundRect(46.0, -17.0, 38.0, 34.0, 9.0)
    q.fill()
    q.stroke()
    q.fillStyle = 0xFF5FD0FF
    for (k in 0 until 4) {
        q.beginPath()
        q.roundRect((50 + k * 8).toDouble(), -30.0, 6.0, 14.0, 2.0)
        q.fill()
    }
    q.strokeStyle = 0xFF0C1A26
    q.lineWidth = 5.0
    q.strokeRect(48.0, -30.0, 34.0, 13.0)
}

internal fun BattleEngine.drawTooth(c: Pen, i: Int, win: Boolean) {
    val g = this.g
    val s = state
    val t = g.teeth[i]
    val p = tooth(i)
    val z = zone() == i && s.view == "play" && s.phase == "brush"
    val cap = i == 2
    val sad = s.view == "away" || !g.brushing && s.view == "play" && g.aim == null
    val hop = sin(min(1.0, t.jump) * 3.14) * 62 + (if (win) abs(sin(g.t * 6 + i)) * 38 else if (sad) 0.0 else abs(sin(g.t * 5 + i * 1.3)) * (if (z) 13 else 6))
    val a = if (t.a.isNaN()) -1.57 + (2 - i) * 0.16 else t.a
    c.save()
    c.translate(p.x, p.y - hop)
    c.scale(p.s, p.s * (if (sad) 0.95 else 1 - t.rec * 0.07))
    c.lineJoin = "round"
    c.lineCap = "round"
    if (t.pow >= 100 && s.view == "play" && s.phase == "brush" && g.end == 0.0) {
        c.save()
        c.translate(0.0, -6.0)
        c.rotate(g.t * 0.9)
        c.fillStyle = TC[i]
        c.globalAlpha = 0.62
        c.beginPath()
        for (k in 0 until 10) {
            val r = 108 + sin(g.t * 6 + k) * 8
            c.moveTo(0.0, 0.0)
            c.arc(0.0, 0.0, r, k * 0.628, k * 0.628 + 0.3)
        }
        c.fill()
        c.globalAlpha = 0.5
        c.beginPath()
        c.arc(0.0, 0.0, 82.0, 0.0, 6.28)
        c.fill()
        c.restore()
    }
    c.fillStyle = 0x61280614
    c.beginPath()
    c.ellipse(0.0, 78 + hop, 54.0, 11.0, 0.0, 0.0, 6.28)
    c.fill()
    if (z) {
        c.strokeStyle = 0xFFFFD76A
        c.lineWidth = 7.0
        c.beginPath()
        c.ellipse(0.0, 78 + hop, 74 + sin(g.t * 8) * 5, 18.0, 0.0, 0.0, 6.28)
        c.stroke()
    }
    val mood = if (win) "win" else if (sad) "sad" else ""
    val goo = t.goo > 0
    still(c, "tooth$i$mood${if (goo) "goo" else ""}", -66.0, -114.0, 132.0, 200.0) { q -> toothPaint(q, i, mood, goo) }
    if (!win) {
        c.save()
        val gx = if (i < 3) 44 else -44
        c.translate(gx.toDouble(), 22.0)
        val ang = if (sad) if (i < 2) 0.5 else 2.6 else a
        c.rotate(ang)
        val f = if (cos(ang) < 0) -1 else 1
        c.scale(1.0, f.toDouble())
        c.translate(-t.rec * 16, 0.0)
        still(c, "brush$i", -40.0, -36.0, 130.0, 60.0) { q -> brushPaint(q, i) }
        if (t.flash > 0.05) {
            c.fillStyle = if (cap) 0xFFFFE48A else 0xFFD5F6FF
            c.globalAlpha = t.flash
            c.beginPath()
            for (k in 0 until 16) {
                val r = if (k % 2 != 0) 16 else 40
                c.lineTo(98 + cos(k * 0.3927) * r, sin(k * 0.3927) * r)
            }
            c.fill()
            c.globalAlpha = 1.0
        }
        c.restore()
        c.fillStyle = 0xFFFFFFFF
        c.lineWidth = 7.0
        c.strokeStyle = 0xFF0C1A26
        for (x in listOf(if (i < 3) 40 else -40, if (i < 3) 22 else -22)) {
            c.beginPath()
            c.arc(x.toDouble(), 30.0, 11.0, 0.0, 6.28)
            c.fill()
            c.stroke()
        }
    } else {
        c.lineWidth = 9.0
        c.strokeStyle = 0xFF0C1A26
        for (d in listOf(-1, 1)) {
            c.beginPath()
            c.moveTo((d * 48).toDouble(), 6.0)
            c.lineTo((d * 74).toDouble(), -34 + sin(g.t * 9 + i) * 12)
            c.stroke()
        }
    }
    c.restore()
}

internal fun BattleEngine.tags(c: Pen) {
    val g = this.g
    val s = state
    val V = s.view
    val play = V == "play" && s.phase == "brush" && g.end == 0.0 && !s.opt
    if (!play && V != "ready") {
        return
    }
    for (i in 0 until 5) {
        val t = g.teeth[i]
        val p = tooth(i)
        val on = play && t.pow >= 100
        if (play) {
            badge(c, i, p.x, p.y + (if (i == 2) 96 else 104) * p.s, 19.0, t.pow / 100, on)
        }
        if (on || V == "ready") {
            val n = TN[i]
            val fs = if (on) 24 else 20
            c.fontSize = fs.toDouble()
            val w = c.measureText(n) + 26
            val y = if (on) p.y - 124 * p.s + sin(g.t * 7 + i) * 6 else p.y + (if (W < H && i == 2) 70 else 104) * p.s
            val x = p.x
            c.fillStyle = TC[i]
            c.strokeStyle = 0xFF0C1A26
            c.lineWidth = 7.0
            c.lineJoin = "round"
            if (on) {
                c.beginPath()
                c.moveTo(x - 12, y + 12)
                c.lineTo(x, y + 32)
                c.lineTo(x + 12, y + 12)
                c.closePath()
                c.stroke()
                c.fill()
            }
            c.beginPath()
            c.roundRect(x - w / 2, y - 18, w, 36.0, 18.0)
            c.stroke()
            c.fill()
            if (on) {
                c.fillRect(x - 9, y + 8, 18.0, 9.0)
            }
            c.fillStyle = 0xFF0C1A26
            c.textAlign = "center"
            c.fillText(n, x, y + fs * 0.35)
        }
    }
    if (V == "ready" && g.met != null && g.t - g.met!!.at < 3) {
        val i = g.met!!.i
        val p = tooth(i)
        c.fontSize = 34.0
        c.textAlign = "center"
        c.lineWidth = 9.0
        c.strokeStyle = 0xFF0C1A26
        val m = c.measureText(TP[i]) / 2 + 10
        val x = max(m, min((if (W > H) 780.0 else W) - m, p.x))
        c.strokeText(TP[i], x, p.y - 118 * p.s)
        c.fillStyle = TC[i]
        c.fillText(TP[i], x, p.y - 118 * p.s)
    }
}

internal fun BattleEngine.badge(c: Pen, i: Int, x: Double, y: Double, r: Double, k: Double, on: Boolean) {
    c.lineWidth = 6.0
    c.strokeStyle = 0xFF0C1A26
    c.fillStyle = if (on) TC[i] else 0xFF22384A
    c.beginPath()
    c.arc(x, y, r + 3, 0.0, 6.2832)
    c.stroke()
    c.fill()
    if (!on) {
        c.strokeStyle = TC[i]
        c.lineWidth = 6.0
        c.lineCap = "round"
        c.beginPath()
        c.arc(x, y, r, -1.571, -1.571 + 6.2832 * max(0.01, k))
        c.stroke()
    }
    c.save()
    c.translate(x, y)
    c.scale(r / 24, r / 24)
    c.fillStyle = if (on) 0xFF0C1A26 else 0xFFFFFFFF
    c.strokeStyle = if (on) 0xFF0C1A26 else 0xFFFFFFFF
    c.lineWidth = 4.0
    c.lineJoin = "round"
    c.lineCap = "round"
    c.beginPath()
    if (i == 0) {
        for (j in 0 until 3) {
            val a = j * 1.047
            val X = sin(a) * 13
            val Y = cos(a) * 13
            c.moveTo(-X, -Y)
            c.lineTo(X, Y)
        }
    }
    if (i == 1) {
        c.moveTo(-12.0, -9.0)
        c.lineTo(12.0, -9.0)
        c.moveTo(-8.0, -1.0)
        c.lineTo(8.0, -1.0)
        c.moveTo(-4.0, 7.0)
        c.lineTo(5.0, 7.0)
        c.moveTo(0.0, 14.0)
        c.lineTo(1.0, 14.0)
    }
    if (i == 2) {
        c.moveTo(-13.0, 9.0)
        c.lineTo(-13.0, -8.0)
        c.lineTo(-5.0, 0.0)
        c.lineTo(0.0, -11.0)
        c.lineTo(5.0, 0.0)
        c.lineTo(13.0, -8.0)
        c.lineTo(13.0, 9.0)
        c.closePath()
        c.fill()
    }
    if (i == 3) {
        c.moveTo(0.0, -14.0)
        c.quadraticCurveTo(9.0, -4.0, 6.0, 7.0)
        c.lineTo(-6.0, 7.0)
        c.quadraticCurveTo(-9.0, -4.0, 0.0, -14.0)
        c.fill()
        c.moveTo(-10.0, 12.0)
        c.lineTo(-6.0, 5.0)
        c.moveTo(10.0, 12.0)
        c.lineTo(6.0, 5.0)
    }
    if (i == 4) {
        c.ellipse(0.0, -4.0, 10.0, 8.0, 0.0, 0.0, 6.28)
        c.moveTo(4.0, 4.0)
        c.quadraticCurveTo(0.0, 12.0, 9.0, 13.0)
    }
    c.stroke()
    c.restore()
}

private fun tailPaint(q: Pen, col: Long) {
    val f = q.createLinearGradient(-136.0, 0.0, 0.0, 0.0)
    f.addColorStop(0.0, col.alpha(0))
    f.addColorStop(1.0, col)
    q.fillGradient = f
    q.beginPath()
    q.moveTo(-136.0, 0.0)
    q.quadraticCurveTo(-40.0, -42.0, 0.0, -38.0)
    q.lineTo(0.0, 38.0)
    q.quadraticCurveTo(-40.0, 42.0, -136.0, 0.0)
    q.fill()
}

private fun markPaint(q: Pen, kind: Int?) {
    q.scale(2.0, 2.0)
    q.fillStyle = 0xFFFFFFFF
    q.strokeStyle = 0xFFFFFFFF
    q.lineWidth = 3.6
    if (kind == 0) {
        q.beginPath()
        for (k in 0 until 3) {
            val e = k * 1.047
            q.moveTo(-cos(e) * 12, -sin(e) * 12)
            q.lineTo(cos(e) * 12, sin(e) * 12)
        }
        q.stroke()
    } else if (kind == 1) {
        q.beginPath()
        q.moveTo(-13.0, 0.0)
        q.quadraticCurveTo(0.0, -13.0, 13.0, 0.0)
        q.quadraticCurveTo(0.0, 13.0, -13.0, 0.0)
        q.fill()
    } else if (kind == 2) {
        q.beginPath()
        for (k in 0 until 10) {
            val e = if (k % 2 != 0) 6 else 14
            q.lineTo(sin(k * 0.6283) * e, -cos(k * 0.6283) * e)
        }
        q.fill()
    } else if (kind == 3) {
        q.beginPath()
        q.moveTo(3.0, -14.0)
        q.lineTo(-8.0, 2.0)
        q.lineTo(-1.0, 2.0)
        q.lineTo(-4.0, 14.0)
        q.lineTo(8.0, -3.0)
        q.lineTo(1.0, -3.0)
        q.closePath()
        q.fill()
    } else {
        q.beginPath()
        q.arc(0.0, 0.0, 9.0, 0.0, 6.2832)
        q.stroke()
    }
}

internal fun BattleEngine.drawShots(c: Pen) {
    val g = this.g
    val INK = 0xFF0C1A26
    fun R(x: Double, y: Double, r: Double) {
        c.beginPath()
        c.arc(x, y, r, 0.0, 6.2832)
    }
    for (o in g.shots) {
        val a = atan2(o.vy, o.vx)
        val r = o.r * min(1.0, 0.5 + o.a * 6)
        val col = TC.getOrElse(o.i) { 0xFF7FE3FF }
        val kind = if (o.i in TC.indices) o.i else null
        c.save()
        c.translate(o.x, o.y)
        c.rotate(a)
        still(c, "tail$kind", -138.0, -44.0, 140.0, 88.0, r / 40) { q -> tailPaint(q, col) }
        c.fillStyle = 0xCCFFFFFF
        for (k in 1 until 4) {
            R(-r * (1.1 + k * 0.6), sin(o.a * 26 + k * 2) * r * 0.5, r * (0.3 - k * 0.055))
            c.fill()
        }
        c.rotate(-a)
        R(0.0, 0.0, r)
        c.lineWidth = if (o.mega) 12.0 else 7.0
        c.strokeStyle = INK
        c.stroke()
        c.fillStyle = if (o.mega) 0xD1BEF0FF else col
        c.fill()
        if (o.mega) {
            c.lineWidth = 9.0
            c.strokeStyle = col
            R(0.0, 0.0, r - 7)
            c.stroke()
            for (k in 0 until 5) {
                R(cos(k * 1.3 + o.a * 5) * r * 0.45, sin(k * 1.3 + o.a * 5) * r * 0.45, r * 0.12)
                c.fillStyle = 0xFFFFFFFF
                c.fill()
            }
        }
        if (!o.mega) {
            c.save()
            c.rotate(o.a * 7)
            still(c, "mark$kind", -34.0, -34.0, 68.0, 68.0, r / 40) { q -> markPaint(q, kind) }
            c.restore()
        }
        c.fillStyle = 0xE6FFFFFF
        c.beginPath()
        c.ellipse(-r * 0.42, -r * 0.5, r * 0.26, r * 0.15, -0.7, 0.0, 6.28)
        c.fill()
        c.restore()
    }
}

internal fun BattleEngine.drawAim(c: Pen) {
    val g = this.g
    val A = g.A
    val duo = state.duo
    if (state.view != "play") {
        return
    }
    for (a in A) {
        val col = if (duo) DC[a.side] else 0xFFFFFFFF
        val hot = if (a.lk != null) 0xFFFFD76A else col
        for (i in if (duo) if (a.side != 0) listOf(3, 4) else listOf(0, 1) else listOf(1, 2, 3)) {
            val p = tooth(i)
            val n = 11
            c.fillStyle = hot
            for (k in 1 until n) {
                val u = (k + g.t * 3 % 1) / n
                val x = p.x + (a.tx - p.x) * u
                val y = p.y - 40 + (a.ty - p.y + 40) * u
                c.globalAlpha = 0.25 + u * 0.6
                c.beginPath()
                c.arc(x, y, 3 + u * 5, 0.0, 6.2832)
                c.fill()
            }
        }
        c.globalAlpha = 1.0
        val R0 = (if (a.lk != null) 60 else 50) + sin(g.t * 16) * 3
        c.save()
        c.translate(a.tx, a.ty)
        c.lineCap = "round"
        for ((q, w) in listOf(Pair(0xFF0C1A26, 15.0), Pair(hot, 8.0))) {
            c.strokeStyle = q
            c.lineWidth = w
            c.beginPath()
            c.arc(0.0, 0.0, R0, 0.0, 6.2832)
            c.stroke()
            c.save()
            c.rotate(g.t * 1.6)
            c.beginPath()
            for (k in 0 until 4) {
                val e = k * 1.5708
                c.moveTo(cos(e) * (R0 - 14), sin(e) * (R0 - 14))
                c.lineTo(cos(e) * (R0 + 16), sin(e) * (R0 + 16))
            }
            c.stroke()
            c.restore()
        }
        if (a.ld > 0.3) {
            c.strokeStyle = 0xFF0C1A26
            c.lineWidth = 20.0
            c.beginPath()
            c.arc(0.0, 0.0, R0 + 32, -1.571, 4.712)
            c.stroke()
            c.strokeStyle = 0xFF5FD0FF
            c.lineWidth = 12.0
            c.beginPath()
            c.arc(0.0, 0.0, R0 + 32, -1.571, -1.571 + 6.2832 * a.ld)
            c.stroke()
        }
        c.restore()
    }
}

internal fun BattleEngine.floss(c: Pen) {
    val g = this.g
    for (k in 0 until 6) {
        val x = flossX(k)
        val y = TY - 14
        val gone = g.t - g.gone[k] < 5
        if (!gone) {
            c.fillStyle = 0xFF58C26A
            c.strokeStyle = 0xFF0C2A16
            c.lineWidth = 5.0
            c.beginPath()
            c.ellipse(x, y + sin(g.t * 6 + k) * 4, 19.0, 25.0, 0.0, 0.0, 6.28)
            c.fill()
            c.stroke()
            c.fillStyle = 0xFFFFFFFF
            for (d in listOf(-7, 7)) {
                c.beginPath()
                c.arc(x + d, y - 5, 6.0, 0.0, 6.28)
                c.fill()
            }
            c.fillStyle = 0xFF0C2A16
            for (d in listOf(-6, 8)) {
                c.beginPath()
                c.arc(x + d, y - 4, 3.0, 0.0, 6.28)
                c.fill()
            }
        }
    }
    val k = g.fk
    val u = min(1.0, (g.t - g.ft) / 0.8)
    val x = flossX(k)
    val y = TY - 170 + (if (u < 1) sin(u * 3.14) * 210 else sin(g.t * 3) * 10)
    c.strokeStyle = 0xFF0C1A26
    c.lineWidth = 13.0
    c.lineCap = "round"
    fun go() {
        c.beginPath()
        c.moveTo(x - 96, y - 74)
        c.quadraticCurveTo(x - 40, y, x, y)
        c.quadraticCurveTo(x + 40, y, x + 96, y - 74)
        c.stroke()
    }
    go()
    c.strokeStyle = 0xFF8FF5FF
    c.lineWidth = 6.0
    go()
    c.fillStyle = 0xFFFFFFFF
    c.strokeStyle = 0xFF0C1A26
    c.lineWidth = 6.0
    for (d in listOf(-1, 1)) {
        c.beginPath()
        c.arc(x + d * 98, y - 78, 17.0, 0.0, 6.28)
        c.fill()
        c.stroke()
    }
}

internal fun BattleEngine.fiveDraw(c: Pen) {
    val g = this.g
    val F = g.hf
    if (F == null) {
        return
    }
    for (d in listOf(0, 1)) {
        val h = handAt(d)
        val on = if (d != 0) F.r else F.l
        val u = if (F.on != 0.0) ease(F.on / 0.3) else 0.0
        val x = h.x + (W / 2 + (if (d != 0) 52 else -52) - h.x) * u
        val z = min(1.0, F.t * 4) * (1 + (if (on) 0.0 else sin(g.t * 7) * 0.06)) * (if (F.on > 0.7) max(0.0, 1 - (F.on - 0.7) * 3.4) else 1.0)
        c.save()
        c.translate(x, h.y)
        c.scale(z * (if (d != 0) -1 else 1), z)
        c.beginPath()
        c.arc(0.0, 0.0, 92.0, 0.0, 6.2832)
        c.lineWidth = 13.0
        c.strokeStyle = 0xFF0C1A26
        c.stroke()
        c.fillStyle = if (on) DC[d] else 0xF0FFFFFF
        c.fill()
        c.lineWidth = 8.0
        c.strokeStyle = DC[d]
        c.beginPath()
        c.arc(0.0, 0.0, 80.0, 0.0, 6.2832)
        c.stroke()
        c.rotate(0.12)
        fun path(e: Double) {
            c.beginPath()
            for ((X, Y, w, l, a) in listOf(
                doubleArrayOf(-24.0, -8.0, 15.0, 46.0, -0.16),
                doubleArrayOf(-8.0, -12.0, 15.0, 56.0, -0.04),
                doubleArrayOf(9.0, -12.0, 15.0, 53.0, 0.06),
                doubleArrayOf(25.0, -6.0, 14.0, 42.0, 0.2),
            )) {
                c.save()
                c.translate(X, Y)
                c.rotate(a)
                c.roundRect(-w / 2 - e, -l - e, w + e * 2, l + 20 + e * 2, w / 2 + e)
                c.restore()
            }
            c.save()
            c.translate(-28.0, 18.0)
            c.rotate(-1.05)
            c.roundRect(-8 - e, -36 - e, 16 + e * 2, 46 + e * 2, 8 + e)
            c.restore()
            c.roundRect(-33 - e, -12 - e, 66 + e * 2, 60 + e * 2, 24 + e)
            c.fill()
        }
        c.fillStyle = 0xFF0C1A26
        path(6.0)
        c.fillStyle = 0xFFFFC38A
        path(0.0)
        c.restore()
    }
}

internal fun BattleEngine.duoDraw(c: Pen) {
    val g = this.g
    val s = state
    if (!s.duo || s.opt || s.view != "play" || g.end != 0.0) {
        return
    }
    for (d in listOf(0, 1)) {
        val p = tooth(if (d != 0) 3 else 0)
        val q = tooth(if (d != 0) 4 else 1)
        val y = if (W > H) H - 19 else TY + 158
        val n = if (d != 0) s.mate else s.hero
        c.fontSize = 21.0
        c.textAlign = "center"
        val w = c.measureText(n) + 34
        // In from the middle of its two warriors when a button stands there.
        val x = if (d != 0) min((p.x + q.x) / 2, W - buttonsEdge - w / 2) else max((p.x + q.x) / 2, buttonsEdge + w / 2)
        namesAt[d] = Stage.Area(x - w / 2, y - 16, w, 32.0)
        c.lineWidth = 7.0
        c.strokeStyle = 0xFF0C1A26
        c.fillStyle = DC[d]
        c.beginPath()
        c.roundRect(x - w / 2, y - 16, w, 32.0, 16.0)
        c.stroke()
        c.fill()
        c.fillStyle = 0xFF0C1A26
        c.fillText(n, x, y + 7)
    }
}

/**
 * In front of the gap beside the middle warrior and about as large as a warrior. A narrow one stands tall in the gap;
 * a wide one is held below the faces. Gone when the villain runs off.
 */
internal fun BattleEngine.drawWeapon(c: Pen, win: Boolean) {
    val picture = weapon?.takeIf { it.ok } ?: return
    if (state.view == "away") return
    val p = tooth(2)
    var size = min(180 * p.s / picture.width, 188 * p.s / picture.height)
    if (picture.width * size > 70 * p.s) size = min(size, 98 * p.s / picture.height)
    val wide = picture.width * size
    val high = picture.height * size
    val bob = sin(g.t * 5 + 2.6) * 4 + if (win) abs(sin(g.t * 6 + 2)) * 30 else 0.0
    c.drawImage(picture, (p.x + tooth(3).x) / 2 - wide / 2, p.y + 118 * p.s - high - bob, wide, high)
}
