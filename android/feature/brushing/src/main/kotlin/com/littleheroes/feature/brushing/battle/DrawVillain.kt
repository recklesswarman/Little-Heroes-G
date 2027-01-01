@file:Suppress("LocalVariableName", "NAME_SHADOWING") // The names of the web's engine.

package com.littleheroes.feature.brushing.battle

import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

internal fun BattleEngine.villain(c: Pen, win: Boolean) {
    val s = state
    val g = this.g
    val b = g.boss
    val m = sheet(s.boss)
    if (!m.ok) {
        return
    }
    val hp = b.hp
    val st = if (win) 3 else if (s.view != "play" && s.view != "away") 0 else if (hp <= 0.2) 2 else if (hp <= 0.5) 1 else 0
    val D = BS * (1 - PB * g.p)
    val sc = 1 + sin(g.t * 3) * 0.018 + b.wind * 0.13 + b.big - b.flinch * 0.07
    c.save()
    var x = b.x
    var y = b.y
    if (s.view == "away") {
        x += g.leave * g.leave * W * 0.9
        y -= abs(sin(g.t * 7)) * 34
    }
    if (win) {
        y -= abs(sin(g.t * 5)) * 30
    }
    c.translate(x, y)
    c.rotate(sin(g.t * 1.3) * 0.035 + b.wind * sin(g.t * 50) * 0.03 + (if (s.view == "away") 0.16 else 0.0) + b.rot + b.flinch * (if (b.kx > 0) 0.09 else -0.09))
    if (g.sp?.k == 6) {
        c.globalAlpha = 0.0
    }
    c.scale(sc, 2 - sc + b.wind * 0.13)
    if (b.sq != 0.0) {
        c.scale(1 - b.sq * 0.7, 1 + b.sq)
    }
    val Z = 600
    val isGolden = g.sur.gold && (s.view == "play" || s.view == "win")
    val bc = rig(if (isGolden) art.golden(m) else m, st, win)
    c.scale(1 + b.j, 1 - b.j)
    c.drawImage(bc, -D / 2 - 40 * D / Z, D / 2 - (Z + 110) * D / Z, D * (Z + 80) / Z, D * (Z + 160) / Z)
    if (!win && s.view == "play") {
        for (o in g.stick) {
            o.a += 0.033
            val r = o.r * min(1.0, o.a * 6)
            val X = o.x * D
            val Y = o.y * D + min(60.0, o.a * 7)
            c.fillStyle = 0xFF0C1A26
            for ((p, q, z) in listOf(
                doubleArrayOf(0.0, 0.0, 1.0),
                doubleArrayOf(0.8, 0.2, 0.7),
                doubleArrayOf(-0.75, 0.25, 0.65),
                doubleArrayOf(0.1, 0.9, 0.5),
            )) {
                c.beginPath()
                c.arc(X + p * r, Y + q * r, r * z + 4, 0.0, 6.28)
                c.fill()
            }
            c.fillStyle = 0xFFFFFFFF
            for ((p, q, z) in listOf(
                doubleArrayOf(0.0, 0.0, 1.0),
                doubleArrayOf(0.8, 0.2, 0.7),
                doubleArrayOf(-0.75, 0.25, 0.65),
                doubleArrayOf(0.1, 0.9, 0.5),
            )) {
                c.beginPath()
                c.arc(X + p * r, Y + q * r, r * z, 0.0, 6.28)
                c.fill()
            }
        }
    }
    c.restore()
    if (g.shell > 0) {
        val r = D * 0.47 * (1 + sin(g.t * 5) * 0.015 + g.shellHit * 0.03)
        val k = g.shell / g.shellMax
        c.fillStyle = rgba(84, 233, 138, 0.2 + k * 0.24)
        c.strokeStyle = 0xFFC9FFDC
        c.lineWidth = 12.0
        c.beginPath()
        c.arc(b.x, b.y, r, 0.0, 6.28)
        c.fill()
        c.stroke()
        c.strokeStyle = 0xD9FFFFFF
        c.lineWidth = 11.0
        c.lineCap = "round"
        c.beginPath()
        c.arc(b.x, b.y, r * 0.86, 3.5, 4.2)
        c.stroke()
        c.strokeStyle = 0xFF0F5A33
        c.lineWidth = 7.0
        val n = ((1 - k) * 9).roundToInt()
        for (i in 0 until n) {
            val a = i * 2.4
            var X = b.x + cos(a) * r
            var Y = b.y + sin(a) * r
            c.beginPath()
            c.moveTo(X, Y)
            for (j in 1 until 5) {
                X -= cos(a + (if (j % 2 != 0) 0.6 else -0.6)) * r * 0.14
                Y -= sin(a + (if (j % 2 != 0) 0.6 else -0.6)) * r * 0.14
                c.lineTo(X, Y)
            }
            c.stroke()
        }
    }
}

internal fun BattleEngine.face(q: Pen, st: Int) {
    val g = this.g
    val f = FC[state.boss]
    val e = f.s[st]
    val sl = if (g.sur.mood == 1 && st < 3) 0.5 else 0.0
    val gold = g.sur.gold && st < 3
    if (g.frozen > 0) {
        return
    }
    if (g.bk < 0) g.bk = g.t + 2
    if (g.t > g.bk + 0.2) {
        g.bk = g.t + 1.6 + random() * 3
    }
    val u = (g.t - g.bk) / 0.2
    val k = max(sl, if (u > 0 && u < 1) sin(u * 3.1416) * 1.15 else 0.0)
    for (i in listOf(0, 4)) {
        val x = e[i] * 1.5
        val y = e[i + 1] * 1.5
        val a = e[i + 2] * 1.62
        val b = e[i + 3] * 1.62
        if (g.dizzy > 0) {
            q.fillStyle = 0xFFFFFFFF
            q.strokeStyle = 0xFF0C1A26
            q.lineWidth = 6.0
            q.beginPath()
            q.ellipse(x, y, max(a, 26.0), max(b, 26.0), 0.0, 0.0, 6.2832)
            q.fill()
            q.stroke()
            q.lineWidth = 5.0
            q.beginPath()
            for (j in 0 until 40) {
                val r = j * 0.55
                val w = j * 0.42 + g.t * 9 * (if (i != 0) 1 else -1)
                q.lineTo(x + cos(w) * r, y + sin(w) * r)
            }
            q.stroke()
            continue
        }
        if (k < 0.06) {
            continue
        }
        q.save()
        q.beginPath()
        q.ellipse(x, y, a, b, 0.0, 0.0, 6.2832)
        q.clip()
        val Y = y - b + b * 2 * min(1.0, k)
        q.fillStyle = if (gold) 0xFFE0A01C else f.l
        q.fillRect(x - a, y - b, a * 2, Y - y + b)
        q.fillStyle = 0xFF0C1A26
        q.fillRect(x - a, Y - 5, a * 2, 6.0)
        q.restore()
        if (k > 0.8) {
            q.strokeStyle = 0xFF0C1A26
            q.lineWidth = 7.0
            q.lineCap = "round"
            q.beginPath()
            q.ellipse(x, y, a * 0.95, b * 0.7, 0.0, 0.25, 2.9)
            q.stroke()
        }
    }
}

internal fun BattleEngine.muck(q: Pen) {
    val g = this.g
    fun R(x: Double, y: Double, r: Double) {
        q.beginPath()
        q.arc(x, y, r, 0.0, 6.2832)
        q.fill()
    }
    q.save()
    for (o in blobs()) {
        val f = max(0.0, min(1.0, ((o.k + 1).toDouble() / o.n - zp(o.z)) * o.n * 1.6))
        if (f <= 0) {
            continue
        }
        val r = o.r * (0.35 + 0.65 * f)
        val wb = sin(g.t * 2 + o.x) * 1.5
        // Four shapes of one color: together in one path they take far longer to draw.
        fun P(e: Double) {
            R(o.x, o.y + wb, r + e)
            R(o.x + r * 0.85, o.y + r * 0.3, r * 0.62 + e)
            R(o.x - r * 0.8, o.y + r * 0.22, r * 0.56 + e)
            q.beginPath()
            q.roundRect(o.x - r * 0.3 - e, o.y, r * 0.5 + e * 2, r * 1.75 + e + wb * 2, r * 0.26 + e)
            q.fill()
        }
        q.fillStyle = 0xFF3F3C0E
        P(5.0)
        q.fillStyle = 0xFFB9B23C
        P(0.0)
        q.fillStyle = 0xFF8D8826
        for ((x, y, z) in listOf(
            doubleArrayOf(0.35, 0.3, 0.2),
            doubleArrayOf(-0.5, 0.3, 0.15),
            doubleArrayOf(0.95, 0.4, 0.16),
        )) {
            q.beginPath()
            q.arc(o.x + x * r, o.y + y * r, z * r, 0.0, 6.2832)
            q.fill()
        }
        q.fillStyle = 0xBFFFFFDC
        q.beginPath()
        q.ellipse(o.x - r * 0.35, o.y - r * 0.45 + wb, r * 0.3, r * 0.16, -0.5, 0.0, 6.2832)
        q.fill()
    }
    q.restore()
}

internal fun BattleEngine.gleam(c: Pen) {
    val g = this.g
    val b = g.boss
    val s = state
    if (s.view != "play" || g.peek != null || g.sp?.k == 6 || g.end != 0.0) {
        return
    }
    val L = blobs().filter { o -> zp(o.z) >= (o.k + 1).toDouble() / o.n }
    if (L.size == 0) {
        return
    }
    for (i in 0 until 3) {
        val u = g.t * 0.8 + i / 3.0
        val a = u % 1
        val o = L[(floorInt(u) * 7 + i * 5) % L.size]
        val q = sin(a * 3.1416) * 25
        val x = b.x + (o.x / 600 - 0.5) * BS
        val y = b.y + (o.y / 600 - 0.5) * BS
        c.fillStyle = 0xFFFFFFFF
        c.beginPath()
        for (k in 0 until 8) {
            val e = if (k % 2 != 0) q * 0.24 else q
            c.lineTo(x + sin(k * 0.7854) * e, y - cos(k * 0.7854) * e)
        }
        c.fill()
    }
}

internal fun BattleEngine.iceDraw(c: Pen) {
    val g = this.g
    val b = g.boss
    if (g.frozen > 0) {
        val k = min(1.0, (4.2 - g.frozen) * 5)
        val w = BS * 0.47 * k
        val h = BS * 0.47 * k
        c.save()
        c.translate(b.x, b.y)
        c.beginPath()
        for ((x, y) in listOf(
            doubleArrayOf(-0.86, -0.72),
            doubleArrayOf(-0.5, -1.0),
            doubleArrayOf(0.42, -1.02),
            doubleArrayOf(0.9, -0.66),
            doubleArrayOf(1.0, 0.5),
            doubleArrayOf(0.8, 1.0),
            doubleArrayOf(-0.82, 1.0),
            doubleArrayOf(-1.02, 0.46),
        )) {
            c.lineTo(x * w, y * h)
        }
        c.closePath()
        c.fillStyle = 0x6B96DEFF
        c.fill()
        c.lineJoin = "round"
        c.lineWidth = 15.0
        c.strokeStyle = 0xFF0C1A26
        c.stroke()
        c.lineWidth = 7.0
        c.strokeStyle = 0xFFE8FAFF
        c.stroke()
        c.fillStyle = 0x80FFFFFF
        c.beginPath()
        c.moveTo(-w * 0.7, -h * 0.5)
        c.lineTo(-w * 0.34, -h * 0.86)
        c.lineTo(-w * 0.16, -h * 0.86)
        c.lineTo(-w * 0.7, -h * 0.16)
        c.fill()
        c.beginPath()
        c.moveTo(w * 0.74, h * 0.3)
        c.lineTo(w * 0.74, h * 0.52)
        c.lineTo(w * 0.4, h * 0.84)
        c.lineTo(w * 0.24, h * 0.84)
        c.fill()
        c.strokeStyle = 0xFFFFFFFF
        c.lineWidth = 6.0
        val n = floorInt((4.2 - g.frozen) * 2.2)
        for (i in 0 until n) {
            val a = i * 2.2 + 0.5
            var X = cos(a) * w * 0.95
            var Y = sin(a) * h * 0.95
            c.beginPath()
            c.moveTo(X, Y)
            for (j in 1 until 4) {
                X -= cos(a + (if (j % 2 != 0) 0.7 else -0.7)) * w * 0.2
                Y -= sin(a + (if (j % 2 != 0) 0.7 else -0.7)) * h * 0.2
                c.lineTo(X, Y)
            }
            c.stroke()
        }
        c.restore()
    }
}

internal fun BattleEngine.bubble(c: Pen) {
    val g = this.g
    val q = g.bub
    val b = g.boss
    bubbleAt = null
    if (q == null || g.t > q.end) {
        return
    }
    val V = state.view
    val wide = W > H
    val k = min(1.0, (g.t - q.t) * 7)
    val fs = 24
    val mw = if (wide) 270 else 300
    c.fontSize = fs.toDouble()
    val L = mutableListOf<String>()
    var l = ""
    for (w in q.text.split(" ")) {
        if (l.isNotEmpty() && c.measureText(l + " " + w) > mw) {
            L.add(l)
            l = w
        } else {
            l = if (l.isNotEmpty()) l + " " + w else w
        }
    }
    L.add(l)
    val bw = L.map { x -> c.measureText(x) }.max() + 44
    val bh = L.size * 30 + 30
    val pan = V != "play" && V != "taunt" || state.opt
    var x: Double
    var y: Double
    if (wide) {
        x = if (pan) 100.0 else W - 24 - bw
        y = if (pan) 24.0 else 312.0
    } else {
        x = if (pan) W - 24 - bw else 24.0
        y = if (pan) 24.0 else 250.0
    }
    if (!pan) {
        bubbleTop?.let { y = it }
        bubbleRight?.let { x = min(x, it - bw) }
    }
    bubbleAt = Stage.Area(x, y, bw, bh.toDouble())
    c.save()
    c.translate(x + bw / 2, y + bh / 2.0)
    c.scale(0.6 + k * 0.4 + sin(k * 3.14) * 0.12, 0.6 + k * 0.4 + sin(k * 3.14) * 0.12)
    c.translate(-bw / 2, -bh / 2.0)
    c.fillStyle = 0xFFFFFFFF
    c.strokeStyle = 0xFF0C1A26
    c.lineWidth = 7.0
    c.lineJoin = "round"
    val tx = max(-150.0, min(bw + 150, b.x - x))
    val ty = max((bh + 34).toDouble(), min((bh + 90).toDouble(), b.y - y))
    val bx = max(34.0, min(bw - 34, tx))
    fun tail() {
        c.beginPath()
        c.moveTo(bx - 17, (bh - 8).toDouble())
        c.lineTo(bx + (tx - bx) * 0.35, min(ty, (bh + 38).toDouble()))
        c.lineTo(bx + 17, (bh - 8).toDouble())
        c.closePath()
    }
    c.beginPath()
    c.roundRect(0.0, 0.0, bw, bh.toDouble(), 24.0)
    c.stroke()
    tail()
    c.stroke()
    c.beginPath()
    c.roundRect(0.0, 0.0, bw, bh.toDouble(), 24.0)
    c.fill()
    tail()
    c.fill()
    c.fillStyle = 0xFF12202C
    c.textAlign = "center"
    L.forEachIndexed { i, t -> c.fillText(t, bw / 2, (38 + i * 30).toDouble()) }
    c.restore()
}

internal fun BattleEngine.enDraw(c: Pen) {
    val g = this.g
    val E = g.en
    if (E == null) {
        return
    }
    val t = E.t
    if (t < 2.75) {
        c.fillStyle = rgba(8, 10, 34, 0.66 * min(1.0, t * 3))
        c.fillRect(-20.0, -20.0, W + 40, H + 40)
        val r = c.createRadialGradient(BX, GY - 60, 20.0, BX, GY - 60, 380.0)
        r.addColorStop(0.0, rgba(255, 90, 90, 0.32 + 0.2 * sin(t * 11)))
        r.addColorStop(1.0, 0x00FF5A5A)
        c.fillGradient = r
        c.fillRect(-20.0, -20.0, W + 40, H + 40)
    } else if (t < 3) {
        c.fillStyle = rgba(255, 255, 255, (3 - t) * 3)
        c.fillRect(-20.0, -20.0, W + 40, H + 40)
    }
    if (t > 2.8 && t < 5.4) {
        val i = ease((t - 2.8) * 4)
        val o = ease((t - 5.05) * 4)
        val x = W / 2 - (1 - i) * W * 1.2 + o * W * 1.2
        val y = if (W > H) 575 else 905
        val nm = (if (g.sur.gold) "Golden " else "") + villainName(state.boss) + "!"
        val col = BOSS[state.boss].sky
        c.save()
        c.translate(x, y.toDouble())
        c.rotate(-0.045)
        c.fillStyle = 0xFF0C1A26
        c.fillRect(-W, -62.0, W * 2, 124.0)
        c.fillStyle = if (g.sur.gold) 0xFFFFB61E else col[1]
        c.fillRect(-W, -52.0, W * 2, 104.0)
        c.fillStyle = 0x29FFFFFF
        for (k in -9 until 10) {
            c.beginPath()
            val q = k * 120 + t * 90 % 120
            c.moveTo(q, -52.0)
            c.lineTo(q + 50, -52.0)
            c.lineTo(q + 10, 52.0)
            c.lineTo(q - 40, 52.0)
            c.fill()
        }
        var z = 84.0
        c.textAlign = "center"
        do {
            z -= 4
            c.fontSize = z
        } while (c.measureText(nm) > W - 90)
        c.lineJoin = "round"
        c.lineWidth = z * 0.2
        c.strokeStyle = 0xFF0C1A26
        c.strokeText(nm, 0.0, z * 0.35)
        c.fillStyle = 0xFFFFFFFF
        c.fillText(nm, 0.0, z * 0.35)
        c.restore()
    }
}

internal fun BattleEngine.drawSplats(c: Pen) {
    val g = this.g
    val L = g.sp2
    if (L.isEmpty()) {
        return
    }
    for (o in L) {
        val k = o.a / 0.42
        if (k >= 1) {
            continue
        }
        c.save()
        c.translate(o.x, o.y)
        c.rotate(o.q)
        if (k < 0.5) {
            val n = 9
            val r = o.r * (0.55 + k * 1.2)
            c.beginPath()
            for (i in 0 until n * 2) {
                val e = if (i % 2 != 0) r * 0.5 else r * (0.8 + i * 7 % 5 * 0.09)
                c.lineTo(cos(i * 3.1416 / n) * e, sin(i * 3.1416 / n) * e)
            }
            c.closePath()
            c.lineJoin = "round"
            c.lineWidth = o.r * 0.16
            c.strokeStyle = o.c
            c.globalAlpha = 1 - k
            c.stroke()
            c.fillStyle = 0xFFFFFFFF
            c.fill()
        }
        c.globalAlpha = 1 - k
        c.lineWidth = o.r * 0.22 * (1 - k)
        c.strokeStyle = 0xFFFFFFFF
        c.beginPath()
        c.arc(0.0, 0.0, o.r * (0.5 + k * 1.1), 0.0, 6.2832)
        c.stroke()
        c.restore()
    }
}
