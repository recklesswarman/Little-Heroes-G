@file:Suppress("LocalVariableName", "NAME_SHADOWING") // The names of the web's engine.

package com.littleheroes.feature.brushing.battle

import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

internal fun BattleEngine.extraDraw(c: Pen) {
    val g = this.g
    val b = g.boss
    val s = state
    val S = g.sur
    val P = g.tp
    val D = BS
    val T = g.t
    val INK = 0xFF0C1A26
    val V = s.view
    fun R(x: Double, y: Double, r: Double) {
        c.beginPath()
        c.arc(x, y, r, 0.0, 6.2832)
    }
    fun both(f: Long, w: Double = 9.0) {
        c.lineCap = "round"
        c.lineJoin = "round"
        c.strokeStyle = INK
        c.lineWidth = w
        c.stroke()
        c.fillStyle = f
        c.fill()
    }
    fun txt(t: String, x: Double, y: Double, z: Double, f: Long) {
        c.fontSize = z
        c.textAlign = "center"
        c.lineJoin = "round"
        c.lineWidth = z * 0.22
        c.strokeStyle = INK
        c.strokeText(t, x, y)
        c.fillStyle = f
        c.fillText(t, x, y)
    }
    if (V == "play" && g.end == 0.0 && !(g.sp?.k == 6) && g.peek == null && g.frozen == 0.0) {
        if (S.mood == 1) {
            for (i in 0 until 3) {
                val a = (T * 0.33 + i / 3.0) % 1
                c.globalAlpha = sin(a * 3.14)
                txt("Z", b.x + D * 0.2 + a * 90 + sin(a * 7) * 14, b.y - D * 0.26 - a * 120, 26 + a * 34, 0xFFD9ECFF)
            }
        }
        if (S.mood == 3) {
            for (i in 0 until 2) {
                val a = (T * 0.4 + i / 2.0) % 1
                c.globalAlpha = sin(a * 3.14)
                txt("Hee hee!", b.x + (if (i != 0) 1 else -1) * D * 0.32, b.y - D * 0.2 - a * 80, 27.0, 0xFFFFF0A8)
            }
        }
        if (S.mood == 2 && (g.rage ?: 0) == 0) {
            for (i in 0 until 4) {
                val a = (T * 0.9 + i / 4.0) % 1
                val d = if (i % 2 != 0) 1 else -1
                c.globalAlpha = (1 - a) * 0.75
                c.fillStyle = 0xFFFFFFFF
                R(b.x + d * (D * 0.22 + a * 60), b.y - D * 0.32 - a * 70, 12 + a * 20)
                c.fill()
            }
        }
        if (S.mood == 4) {
            val a = sin(T * 1.6) * D * 0.16
            c.globalAlpha = 0.28
            c.fillStyle = 0xFF0C1A26
            for (i in 1 until 4) {
                c.beginPath()
                c.ellipse(b.x - a * i * 0.55, GY - 66, D * 0.2, 16.0, 0.0, 0.0, 6.28)
                c.fill()
            }
        }
        c.globalAlpha = 1.0
    }
    if (S.gold && (V == "play" || V == "win") && g.peek == null) {
        for (i in 0 until 9) {
            val a = (T * 0.55 + i * 0.37) % 1
            val x = b.x + cos(i * 2.4) * D * (0.2 + i % 3 * 0.1) * (1 - PB * g.p)
            val y = b.y + sin(i * 2.4) * D * (0.18 + i % 4 * 0.08) * (1 - PB * g.p)
            val q = sin(a * 3.14) * 24
            c.fillStyle = 0xFFFFFBE0
            c.beginPath()
            for (k in 0 until 8) {
                val e = if (k % 2 != 0) q * 0.26 else q
                c.lineTo(x + sin(k * 0.785) * e, y - cos(k * 0.785) * e)
            }
            c.fill()
        }
    }
    if (P != null && P.i == 4) {
        val p = tooth(4)
        val k = min(1.0, P.t / 0.5)
        val ex = p.x + (b.x + D * 0.2 - p.x) * k
        val ey = p.y - 20 + (b.y + 20 - p.y + 20) * k - sin(k * 3.14) * 120
        val tug = P.tug
        if (P.t < 3.7) {
            fun ln(f: () -> Unit) {
                c.lineCap = "round"
                for ((q, w) in listOf(Pair(INK, 19.0), Pair(0xFFE6C8FF, 10.0))) {
                    c.strokeStyle = q
                    c.lineWidth = w
                    f()
                    c.stroke()
                }
            }
            ln({
                c.beginPath()
                c.moveTo(p.x - 40, p.y + 20)
                c.quadraticCurveTo((p.x + ex) / 2 + 40, (p.y + ey) / 2 + (1 - tug) * 90, ex, ey)
            })
            if (k >= 1) {
                for (i in 0 until 4) {
                    ln({
                        c.beginPath()
                        c.ellipse(b.x, b.y - 60 + i * 52, D * (0.29 - abs(i - 1.5) * 0.02) * (1 - tug * 0.08), 26.0, -0.08, 0.1, 3.04)
                    })
                }
            }
        }
    }
    if (P != null && P.i == 1) {
        val a = minOf(1.0, P.t * 3, (P.d - P.t) * 3)
        val x = P.x
        val y = P.y + 150
        c.globalAlpha = a
        for (i in 0 until 9) {
            val u = i / 8.0
            val w = 26 + u * 112
            val X = x + sin(T * 9 + i * 0.8) * (10 + u * 16)
            val Y = y - i * 42
            c.beginPath()
            c.ellipse(X, Y, w, 15 + u * 11, 0.0, 0.0, 6.28)
            c.fillStyle = if (i % 2 != 0) 0xC754E98A else 0xD9D6FFE6
            c.strokeStyle = INK
            c.lineWidth = 7.0
            c.stroke()
            c.fill()
            c.strokeStyle = 0xE6FFFFFF
            c.lineWidth = 5.0
            c.beginPath()
            c.ellipse(X, Y, w * 0.8, 9 + u * 7, 0.0, T * 14 + i, T * 14 + i + 2)
            c.stroke()
        }
        for (i in 0 until 7) {
            val A = T * 7 + i * 0.9
            val u = (i * 0.17 + T * 0.5) % 1
            c.save()
            c.translate(x + cos(A) * (60 + u * 110), y - u * 340)
            c.rotate(A * 2)
            c.beginPath()
            c.moveTo(-20.0, 0.0)
            c.quadraticCurveTo(0.0, -17.0, 20.0, 0.0)
            c.quadraticCurveTo(0.0, 17.0, -20.0, 0.0)
            both(0xFF1FAE62, 6.0)
            c.restore()
        }
        c.globalAlpha = 1.0
    }
    if (P != null && P.i == 3) {
        for (q in P.R) {
            c.save()
            c.translate(q.x, q.y)
            c.rotate(q.a)
            val f = 34 + random() * 22
            c.beginPath()
            c.moveTo(-58.0, -13.0)
            c.lineTo(-58 - f, 0.0)
            c.lineTo(-58.0, 13.0)
            both(0xFFFFB02E, 6.0)
            c.beginPath()
            c.roundRect(-58.0, -13.0, 94.0, 26.0, 12.0)
            both(listOf(0xFFFF8A7A, 0xFF5FBAFF, 0xFFFFD76A, 0xFF54E98A, 0xFFC98BFF)[q.k], 7.0)
            c.beginPath()
            c.roundRect(24.0, -17.0, 40.0, 34.0, 11.0)
            both(0xFFFFFFFF, 7.0)
            for (i in 0 until 3) {
                c.beginPath()
                c.roundRect((28 + i * 11).toDouble(), -33.0, 8.0, 17.0, 3.0)
                both(0xFF7FE3FF, 4.0)
            }
            for (d in listOf(-1, 1)) {
                c.beginPath()
                c.moveTo(-46.0, (d * 13).toDouble())
                c.lineTo(-64.0, (d * 31).toDouble())
                c.lineTo(-26.0, (d * 13).toDouble())
                both(0xFFFFFFFF, 5.0)
            }
            c.restore()
        }
    }
    val Q = g.hp
    if (Q != null && Q.k < 3) {
        val m = pic(HELP[Q.k])
        if (Q.k == 2) {
            listOf(0xFFFF5A6E, 0xFFFFA23D, 0xFFFFE14D, 0xFF54E98A, 0xFF5FBAFF, 0xFFB46BFF).forEachIndexed { i, f ->
                c.strokeStyle = f
                c.lineWidth = 15.0
                c.lineCap = "butt"
                c.beginPath()
                var x = -40.0
                while (x < Q.x - 40) {
                    c.lineTo(x, Q.y - 20 + i * 14 + sin(x * 0.02 - T * 5) * 10)
                    x += 24
                }
                c.stroke()
            }
        }
        if (Q.k == 1 && Q.t > 1.1 && Q.t < 3.8) {
            for ((f, w) in listOf(Pair(INK, 62.0), Pair(0xFF7FD8FF, 48.0), Pair(0xFFE8FAFF, 20.0))) {
                c.strokeStyle = f
                c.lineWidth = w + sin(T * 20) * 4
                c.lineCap = "round"
                c.beginPath()
                c.moveTo(Q.x + 20, Q.y - 90)
                c.quadraticCurveTo((Q.x + b.x) / 2, min(Q.y, b.y) - 260, b.x, b.y - 40)
                c.stroke()
            }
            c.fillStyle = 0xFFFFFFFF
            for (i in 0 until 10) {
                R(b.x + cos(i * 2.1 + T * 6) * 80, b.y - 40 + sin(i * 1.7 + T * 7) * 60, (14 + i % 3 * 6).toDouble())
                c.fill()
            }
        }
        val z = listOf(230, 280, 240)[Q.k]
        if (Q.k == 0) {
            val q = c.createRadialGradient(Q.x, Q.y, 10.0, Q.x, Q.y, 170.0)
            q.addColorStop(0.0, 0xF2FFFAD2)
            q.addColorStop(1.0, 0x00FFDC78)
            c.fillGradient = q
            R(Q.x, Q.y, 170.0)
            c.fill()
        }
        if (m.ok) {
            c.save()
            c.translate(Q.x, Q.y)
            c.rotate(sin(T * 5) * 0.08)
            c.scale((if (Q.k == 0) 1 else -1).toDouble(), 1.0)
            c.drawImage(m, -z / 2.0, -z / 2.0, z.toDouble(), z.toDouble())
            c.restore()
        }
    }
}

internal fun BattleEngine.friend(c: Pen, i: Int, x: Double, y: Double, z: Double, rot: Double = 0.0, sq: Double = 0.0) {
    val m = pic(BOSS[i].pic)
    if (!m.ok) {
        return
    }
    val F = m.width / 2
    c.save()
    c.translate(x, y)
    c.rotate(rot)
    c.scale(1 + sq, 1 - sq)
    c.drawImage(m, F, F, F, F, -z / 2, -z / 2, z, z)
    c.restore()
}

internal fun BattleEngine.palDraw(c: Pen) {
    val g = this.g
    val P = g.hp
    if (P == null || P.k != 3 || P.x.isNaN()) {
        return
    }
    val T = g.t
    val col = BOSS[P.b].sky[2]
    val z = if (W > H) 270 else 290
    val q = c.createRadialGradient(P.x, P.y, 10.0, P.x, P.y, z * 0.62)
    q.addColorStop(0.0, 0xD9FFFFFF)
    q.addColorStop(1.0, 0x00FFFFFF)
    c.fillGradient = q
    c.beginPath()
    c.arc(P.x, P.y, z * 0.62, 0.0, 6.2832)
    c.fill()
    friend(c, P.b, P.x, P.y, z.toDouble(), sin(T * 5) * 0.07, sin(T * 12) * 0.03)
    for (o in P.B) {
        c.beginPath()
        c.arc(o.x, o.y, 27.0, 0.0, 6.2832)
        c.lineWidth = 9.0
        c.strokeStyle = 0xFF0C1A26
        c.stroke()
        c.fillStyle = col
        c.fill()
        c.fillStyle = 0xFFFFFFFF
        c.beginPath()
        c.ellipse(o.x - 9, o.y - 11, 9.0, 6.0, -0.6, 0.0, 6.2832)
        c.fill()
    }
    if (P.t > 0.9 && P.t < 5) {
        val n = BOSS[P.b].friend
        c.fontSize = 22.0
        c.textAlign = "center"
        val w = c.measureText(n) + 30
        val x = max(w / 2 + 10, P.x)
        val y = P.y + z * 0.5
        c.lineWidth = 7.0
        c.strokeStyle = 0xFF0C1A26
        c.fillStyle = 0xFFFFFFFF
        c.beginPath()
        c.roundRect(x - w / 2, y - 19, w, 38.0, 19.0)
        c.stroke()
        c.fill()
        c.fillStyle = 0xFF0C1A26
        c.fillText(n, x, y + 8)
    }
}

internal fun BattleEngine.partyDraw(c: Pen) {
    val g = this.g
    val e = g.end
    val INK = 0xFF0C1A26
    if (!(e > 5)) {
        return
    }
    val T = g.t
    val L = BEAT.filter { i -> i != state.boss }.take(if (W > H) 4 else 2)
    L.forEachIndexed { k, i ->
        val d = k % 2
        val n = k / 2
        val u = ease((e - 5.4 - k * 0.18) * 2)
        val z = if (W > H) 190 else 200
        val x = if (d != 0) W - 95 - n * 150 else (95 + n * 150).toDouble()
        val y = (if (W > H) 330 else 520) + n * 150
        friend(c, i, x + (1 - u) * (if (d != 0) 300 else -300), y - abs(sin(T * 6 + k)) * 34, z.toDouble(), sin(T * 6 + k) * 0.1, sin(T * 12 + k) * 0.04)
    }
    val p = tooth(2)
    val u = min(1.0, max(0.0, (e - 6) / 0.5))
    val y = p.y - 165 - (1 - u * u) * H * 0.8 - abs(sin(T * 6 + 2)) * 38
    if (e > 6) {
        c.save()
        c.translate(p.x, y)
        c.scale(1.25, 1.25)
        fun both(f: Long, w: Double = 9.0) {
            c.lineJoin = "round"
            c.lineWidth = w
            c.strokeStyle = INK
            c.stroke()
            c.fillStyle = f
            c.fill()
        }
        for (d in listOf(-1, 1)) {
            for ((q, w) in listOf(Pair(INK, 19.0), Pair(0xFFFFC83D, 9.0))) {
                c.strokeStyle = q
                c.lineWidth = w
                c.beginPath()
                c.arc((d * 40).toDouble(), -22.0, 18.0, if (d > 0) -1.4 else 1.75, if (d > 0) 1.4 else 4.54)
                c.stroke()
            }
        }
        c.beginPath()
        c.roundRect(-8.0, 16.0, 16.0, 24.0, 3.0)
        both(0xFFE8A51F)
        c.beginPath()
        c.roundRect(-32.0, 36.0, 64.0, 18.0, 6.0)
        both(0xFF8A4B22)
        c.beginPath()
        c.moveTo(-42.0, -52.0)
        c.lineTo(42.0, -52.0)
        c.quadraticCurveTo(40.0, 22.0, 0.0, 24.0)
        c.quadraticCurveTo(-40.0, 22.0, -42.0, -52.0)
        c.closePath()
        both(0xFFFFC83D)
        c.fillStyle = 0x99FFFFFF
        c.beginPath()
        c.ellipse(-24.0, -26.0, 7.0, 18.0, 0.1, 0.0, 6.2832)
        c.fill()
        c.beginPath()
        for (k in 0 until 10) {
            val r = if (k % 2 != 0) 8 else 18
            c.lineTo(4 + sin(k * 0.6283) * r, -20 - cos(k * 0.6283) * r)
        }
        c.closePath()
        both(0xFFFFFFFF, 5.0)
        c.restore()
    }
}
