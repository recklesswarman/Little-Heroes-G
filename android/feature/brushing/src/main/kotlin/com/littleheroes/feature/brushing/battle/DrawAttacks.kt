@file:Suppress("LocalVariableName", "NAME_SHADOWING") // The names of the web's engine.

package com.littleheroes.feature.brushing.battle

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

internal fun BattleEngine.drawBug(c: Pen, q: Bug) {
    val y = q.y
    val col = listOf(0xFFB46BFF, 0xFFFF7DB8, 0xFFFF9A3D, 0xFF5FD36A)[q.k]
    c.save()
    c.translate(q.x, y)
    c.scale(q.d.toDouble(), 1.0)
    c.strokeStyle = 0xFF1A0F26
    c.lineWidth = 4.0
    c.fillStyle = 0xE6E6F6FF
    for (k in listOf(-1, 1)) {
        c.save()
        c.translate((k * 14).toDouble(), -22.0)
        c.rotate(k * (0.7 + sin(q.p * 34) * 0.4))
        c.beginPath()
        c.ellipse(0.0, -20.0, 11.0, 24.0, 0.0, 0.0, 6.28)
        c.fill()
        c.stroke()
        c.restore()
    }
    c.lineWidth = 5.0
    c.fillStyle = if (q.hit > 0.3) 0xFFFFFFFF else col
    c.beginPath()
    c.moveTo(-14.0, -26.0)
    c.lineTo(-24.0, -44.0)
    c.lineTo(-4.0, -31.0)
    c.moveTo(14.0, -26.0)
    c.lineTo(24.0, -44.0)
    c.lineTo(4.0, -31.0)
    c.fill()
    c.stroke()
    c.beginPath()
    c.ellipse(0.0, 0.0, 33.0, 30.0, 0.0, 0.0, 6.28)
    c.fill()
    c.stroke()
    c.fillStyle = 0xFFFFFFFF
    for (x in listOf(-9, 14)) {
        c.beginPath()
        c.arc(x.toDouble(), -6.0, 9.0, 0.0, 6.28)
        c.fill()
    }
    c.fillStyle = 0xFF1A0F26
    for (x in listOf(-6, 17)) {
        c.beginPath()
        c.arc(x.toDouble(), -5.0, 4.5, 0.0, 6.28)
        c.fill()
    }
    c.beginPath()
    c.moveTo(-19.0, -20.0)
    c.lineTo(0.0, -12.0)
    c.moveTo(25.0, -20.0)
    c.lineTo(8.0, -12.0)
    c.stroke()
    c.fillStyle = 0xFF1A0F26
    c.beginPath()
    c.arc(4.0, 9.0, 11.0, 0.0, 3.14)
    c.fill()
    c.fillStyle = 0xFFFFFFFF
    c.fillRect(-3.0, 9.0, 5.0, 5.0)
    c.fillRect(7.0, 9.0, 5.0, 5.0)
    c.restore()
}

internal fun BattleEngine.drawOver(c: Pen) {
    val g = this.g
    val b = g.boss
    val s = state
    val P = g.sp
    val INK = 0xFF0C1A26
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
    val rage = g.rage
    if (rage != null && s.view == "play" && g.end == 0.0 && g.peek == null && g.dizzy == 0.0) {
        for (i in 0 until 4 * rage) {
            val a = (g.t * 0.9 + i.toDouble() / (4 * rage)) % 1
            val d = if (i % 2 != 0) 1 else -1
            c.globalAlpha = (1 - a) * 0.7
            c.fillStyle = 0xFFFFFFFF
            R(b.x + d * (BS * 0.2 + a * 60), b.y - BS * 0.34 - a * 90, 12 + a * 22)
            c.fill()
        }
    }
    c.globalAlpha = 1.0
    if (g.dizzy > 0) {
        for (i in 0 until 5) {
            val a = g.t * 3 + i * 1.2566
            val x = b.x + cos(a) * BS * 0.28
            val y = b.y - BS * 0.4 + sin(a) * 34
            val r = 20 + sin(a) * 5
            c.beginPath()
            for (k in 0 until 10) {
                val q = if (k % 2 != 0) r * 0.48 else r
                c.lineTo(x + sin(k * 0.6283 + a) * q, y - cos(k * 0.6283 + a) * q)
            }
            c.closePath()
            both(0xFFFFD76A, 7.0)
        }
    }
    if (P != null) {
        for (o in P.I) {
            if (o.a < 0) {
                continue
            }
            val j = if (o.hit != 0.0) (random() - 0.5) * 12 * o.hit else 0.0
            c.save()
            c.translate(o.x + j, o.y)
            val S = 1 + o.hit * 0.12
            if (P.k == 0) {
                val q = (0.45 + 0.55 * o.hp / o.top) * min(1.0, o.a * 6) * o.r / 84
                c.scale(q, q)
                c.beginPath()
                for (i in 0..40) {
                    val A = i * 0.15708
                    val w = 78 + sin(A * 5 + o.x) * 15 + (if (sin(A) > 0.5) 22 * abs(sin(A * 4)) else 0.0)
                    c.lineTo(cos(A) * w, sin(A) * w)
                }
                c.closePath()
                both(0xFFE8942A, 12.0)
                c.fillStyle = 0xE6FFE2A0
                c.beginPath()
                c.ellipse(-26.0, -32.0, 25.0, 13.0, -0.5, 0.0, 6.28)
                c.fill()
                R(14.0, -46.0, 7.0)
                c.fill()
            }
            if (P.k == 1) {
                val u = min(1.0, o.a * 2)
                val h = 430 * u
                c.translate(0.0, GY + 40 - o.y)
                fun wv(y: Double) = sin(g.t * 3 + o.x + y * 0.013) * 30 * (y / 430)
                fun side(d: Int): List<DoubleArray> {
                    val L = mutableListOf<DoubleArray>()
                    for (i in 0..12) {
                        val y = h * i / 12
                        L.add(doubleArrayOf(wv(y) + d * (38 - 27 * i / 12.0), -y))
                    }
                    return L
                }
                c.fillStyle = 0xFF5B1730
                c.beginPath()
                c.ellipse(0.0, 0.0, 70.0, 20.0, 0.0, 0.0, 6.28)
                c.fill()
                c.beginPath()
                c.ellipse(0.0, 0.0, 38.0, 11.0, 0.0, 0.0, 3.15)
                both(0xFF35B56A, 12.0)
                c.beginPath()
                for ((x, y) in side(-1)) {
                    c.lineTo(x, y)
                }
                for ((x, y) in side(1).reversed()) {
                    c.lineTo(x, y)
                }
                c.closePath()
                both(if (o.hit > 0.5) 0xFFFFFFFF else 0xFF35B56A, 12.0)
                c.fillStyle = if (o.hit > 0.5) 0xFFFFFFFF else 0xFF35B56A
                c.beginPath()
                c.ellipse(0.0, 0.0, 36.0, 10.0, 0.0, 0.0, 6.28)
                c.fill()
                c.fillStyle = 0xFFC5F7D2
                for (i in 1 until 7) {
                    val y = h * i / 8
                    c.beginPath()
                    c.ellipse(wv(y) + 9 - i, -y, (11 - i).toDouble(), 8 - i * 0.6, 0.0, 0.0, 6.28)
                    c.fill()
                }
            }
            if (P.k == 2) {
                c.rotate(o.ang)
                c.beginPath()
                c.moveTo(-86.0, 0.0)
                for (i in 0 until 5) {
                    c.quadraticCurveTo((-60 + i * 12).toDouble(), -34 - random() * 9, (-44 + i * 20).toDouble(), -17.0)
                }
                c.lineTo(62.0, 0.0)
                for (i in 4 downTo 0) {
                    c.quadraticCurveTo((-50 + i * 20).toDouble(), 34 + random() * 9, (-56 + i * 14).toDouble(), 17.0)
                }
                c.closePath()
                both(0xFFFF7A2D, 9.0)
                c.beginPath()
                c.moveTo(-34.0, -10.0)
                c.lineTo(40.0, -9.0)
                c.lineTo(58.0, 0.0)
                c.lineTo(40.0, 9.0)
                c.lineTo(-34.0, 10.0)
                c.closePath()
                both(0xFFFFE08A, 5.0)
                c.beginPath()
                c.roundRect(-44.0, -20.0, 11.0, 40.0, 4.0)
                both(0xFF8D2A20, 5.0)
            }
            if (P.k == 3) {
                c.rotate(o.a * 1.6)
                c.scale(o.r / 56, o.r / 56)
                c.beginPath()
                for (i in 0 until 8) {
                    val q = 50 + i * 7 % 3 * 8
                    c.lineTo(cos(i * 0.785) * q, sin(i * 0.785) * q)
                }
                c.closePath()
                both(0xFF9A6AD0, 11.0)
                c.fillStyle = 0xFFD9BCF7
                c.beginPath()
                c.moveTo(-30.0, -26.0)
                c.lineTo(6.0, -40.0)
                c.lineTo(2.0, -8.0)
                c.closePath()
                c.fill()
                c.fillStyle = 0xFF6F4A9E
                c.beginPath()
                c.moveTo(8.0, 8.0)
                c.lineTo(40.0, 2.0)
                c.lineTo(20.0, 36.0)
                c.closePath()
                c.fill()
            }
            if (P.k == 4) {
                R(0.0, 0.0, o.r)
                c.strokeStyle = INK
                c.lineWidth = 9.0
                c.stroke()
                c.fillStyle = 0xC78CDCFF
                c.fill()
                c.strokeStyle = 0xFFFFFFFF
                c.lineWidth = 5.0
                R(0.0, 0.0, o.r - 6)
                c.stroke()
                c.fillStyle = 0xFFFFFFFF
                c.beginPath()
                c.ellipse(-o.r * 0.36, -o.r * 0.4, o.r * 0.24, o.r * 0.14, -0.7, 0.0, 6.28)
                c.fill()
                for (i in 0 until 3) {
                    R(cos(i * 2 + o.a) * o.r * 0.4, o.r * 0.25 + sin(i * 3 + o.a * 2) * o.r * 0.2, 5.0)
                    c.fill()
                }
            }
            if (P.k == 5) {
                c.rotate(o.ang)
                c.scale(S, S)
                val n = o.hp.toDouble() / o.top
                c.beginPath()
                for (i in 0..36) {
                    val A = i * 0.17453
                    val bite = if (i / 36.0 > n) 0.62 + 0.12 * sin(i * 2.6) else 1.0
                    c.lineTo(cos(A) * o.r * bite, sin(A) * o.r * bite)
                }
                c.closePath()
                both(0xFFD79A55, 13.0)
                c.fillStyle = 0xFF5A3413
                for (i in 0 until 9) {
                    val A = i * 2.4
                    val q = 18 + i * 9
                    if (A % 6.28 / 6.28 < n) {
                        c.beginPath()
                        c.ellipse(cos(A) * q, sin(A) * q, 13.0, 10.0, A, 0.0, 6.28)
                        c.fill()
                    }
                }
                c.rotate(-o.ang)
                c.fillStyle = INK
                for (x in listOf(-32, 32)) {
                    c.beginPath()
                    c.ellipse(x.toDouble(), -18.0, 11.0, 15.0, 0.0, 0.0, 6.28)
                    c.fill()
                }
                c.lineWidth = 9.0
                c.strokeStyle = INK
                c.beginPath()
                c.moveTo(-54.0, -48.0)
                c.lineTo(-20.0, -36.0)
                c.moveTo(54.0, -48.0)
                c.lineTo(20.0, -36.0)
                c.stroke()
                c.beginPath()
                c.arc(0.0, 18.0, 28.0, 0.2, 2.94)
                c.closePath()
                c.fillStyle = 0xFFFFFFFF
                c.fill()
                c.lineWidth = 7.0
                c.stroke()
            }
            if (P.k == 6) {
                val m = pic(BOSS[6].pic)
                val F = m.width / 2
                val st = if (b.hp <= 0.2) 2 else if (b.hp <= 0.5) 1 else 0
                val gg = o.real && o.a > 2 && sin(o.a * 2.6) > 0.25
                val q = 300 * (1 + (if (gg) sin(o.a * 34) * 0.05 else 0.0))
                c.rotate(if (gg) sin(o.a * 34) * 0.06 else sin(o.a * 1.7 + o.i) * 0.05)
                if (m.ok) {
                    c.drawImage(m, st % 2 * F, floorInt(st / 2.0) * F, F, F, -q / 2, -q / 2, q, q)
                }
                if (gg) {
                    c.fontSize = 34.0
                    c.textAlign = "center"
                    c.lineWidth = 8.0
                    c.strokeStyle = INK
                    c.strokeText("Hee hee!", 0.0, -132.0)
                    c.fillStyle = 0xFFFFFFFF
                    c.fillText("Hee hee!", 0.0, -132.0)
                }
            }
            if (P.k == 7) {
                c.rotate(sin(o.a * 2 + o.i) * 0.2)
                c.scale(S, S)
                c.beginPath()
                c.moveTo(0.0, -54.0)
                c.lineTo(28.0, -18.0)
                c.lineTo(20.0, 40.0)
                c.lineTo(-20.0, 40.0)
                c.lineTo(-28.0, -18.0)
                c.closePath()
                both(if (o.hit > 0.5) 0xFFFFFFFF else if (o.i % 2 != 0) 0xFF4FD1B8 else 0xFFFFC062, 11.0)
                c.fillStyle = 0x8CFFFFFF
                c.beginPath()
                c.moveTo(0.0, -48.0)
                c.lineTo(-22.0, -16.0)
                c.lineTo(-14.0, 34.0)
                c.lineTo(-4.0, -10.0)
                c.closePath()
                c.fill()
                if (o.hp < o.top) {
                    c.strokeStyle = INK
                    c.lineWidth = 5.0
                    c.beginPath()
                    c.moveTo(16.0, -28.0)
                    c.lineTo(2.0, -4.0)
                    c.lineTo(12.0, 12.0)
                    c.lineTo(0.0, 32.0)
                    c.stroke()
                }
            }
            if (P.k == 8) {
                c.rotate(o.i + o.a * 2)
                c.beginPath()
                c.roundRect(-34.0, -12.0, 68.0, 24.0, 12.0)
                both(listOf(0xFFFF5A8A, 0xFFFFD23F, 0xFF46C8FF, 0xFF6FE07A, 0xFFB37BFF)[o.i % 5], 9.0)
                c.fillStyle = 0xA6FFFFFF
                c.beginPath()
                c.roundRect(-24.0, -8.0, 36.0, 6.0, 3.0)
                c.fill()
            }
            if (P.k == 9) {
                c.rotate(o.ang)
                c.scale(o.r / 56, o.r / 56)
                val L = listOf(doubleArrayOf(-26.0, 6.0, 27.0), doubleArrayOf(24.0, 10.0, 28.0), doubleArrayOf(-4.0, -26.0, 28.0), doubleArrayOf(2.0, 22.0, 25.0), doubleArrayOf(30.0, -18.0, 18.0), doubleArrayOf(-32.0, -20.0, 18.0))
                c.fillStyle = INK
                for ((x, y, q) in L) {
                    R(x, y, q + 6)
                    c.fill()
                }
                c.fillStyle = 0xFFFFE37A
                for ((x, y, q) in L) {
                    R(x, y, q)
                    c.fill()
                }
                c.fillStyle = 0xFFFFFBE6
                for ((x, y, q) in L) {
                    R(x - 4, y - 5, q * 0.72)
                    c.fill()
                }
                c.fillStyle = 0xFFD98A2B
                R(4.0, 4.0, 9.0)
                c.fill()
            }
            if (P.k == 10) {
                val n = o.hp.toDouble() / o.top
                val u = min(1.0, o.a * 1.6)
                c.globalAlpha = 0.95
                c.scale(0.62 + 0.38 * n, 1.0)
                c.beginPath()
                c.moveTo(-72.0, -46.0)
                c.quadraticCurveTo(0.0, -84.0, 72.0, -46.0)
                var x = 72.0
                for (i in 0 until 4) {
                    val h = (34 + (i * 37 + o.i * 23) % 50 + sin(g.t * 2 + i) * 5) * u * (0.5 + 0.5 * n)
                    c.lineTo(x, -20 + h)
                    c.quadraticCurveTo(x - 18, h + 18, x - 30, -20 + h)
                    c.lineTo(x - 30, -8.0)
                    x -= 36
                    c.quadraticCurveTo(x + 3, -20.0, x, -8.0)
                }
                c.closePath()
                both(0xFFC9781C, 10.0)
                c.fillStyle = 0xD9FFDC8C
                c.beginPath()
                c.ellipse(-26.0, -52.0, 30.0, 8.0, -0.12, 0.0, 6.28)
                c.fill()
                c.globalAlpha = 1.0
            }
            if (P.k == 11) {
                val q = 1 - o.k
                c.strokeStyle = 0x8C0C1A26
                c.lineWidth = 16.0
                R(0.0, 0.0, 50 + q * 74)
                c.stroke()
                c.strokeStyle = if (q < 0.35) 0xFFFF5A5A else 0xFFEAFF5C
                c.lineWidth = 9.0
                R(0.0, 0.0, 50 + q * 74)
                c.stroke()
                c.rotate(-0.5)
                c.beginPath()
                c.moveTo(-54.0, 0.0)
                c.quadraticCurveTo(-34.0, -40.0, 0.0, -38.0)
                c.quadraticCurveTo(34.0, -40.0, 54.0, 0.0)
                c.quadraticCurveTo(34.0, 40.0, 0.0, 38.0)
                c.quadraticCurveTo(-34.0, 40.0, -54.0, 0.0)
                c.closePath()
                both(0xFFF4E93A, 9.0)
                c.fillStyle = 0xFFFFFFFF
                for ((x, y) in listOf(
                    doubleArrayOf(-18.0, -12.0),
                    doubleArrayOf(8.0, -20.0),
                    doubleArrayOf(22.0, 2.0),
                    doubleArrayOf(-6.0, 14.0),
                    doubleArrayOf(-28.0, 6.0),
                    doubleArrayOf(10.0, 20.0),
                )) {
                    R(x, y, 4.5)
                    c.fill()
                }
                c.rotate(0.5)
                c.fillStyle = INK
                for (x in listOf(-13, 13)) {
                    c.beginPath()
                    c.ellipse(x.toDouble(), -4.0, 5.0, 7.0, 0.0, 0.0, 6.28)
                    c.fill()
                }
                c.strokeStyle = INK
                c.lineWidth = 5.0
                c.beginPath()
                c.moveTo(-24.0, -20.0)
                c.lineTo(-8.0, -14.0)
                c.moveTo(24.0, -20.0)
                c.lineTo(8.0, -14.0)
                c.stroke()
                c.beginPath()
                c.arc(0.0, 18.0, 9.0, 3.4, 6.02)
                c.stroke()
            }
            if (P.k == 12) {
                val q = 1 - max(0.0, 0.24 - o.b) * 1.3
                val z = o.r / 60
                c.scale(z * (2 - q), z * q)
                c.beginPath()
                c.roundRect(-52.0, -44.0, 104.0, 88.0, 30.0)
                both(if (o.i % 2 != 0) 0xFFFFE0EC else 0xFFFFFFFF, 11.0)
                c.fillStyle = 0x5996BEE1
                c.beginPath()
                c.roundRect(-44.0, 14.0, 88.0, 22.0, 14.0)
                c.fill()
                c.fillStyle = INK
                for (x in listOf(-17, 17)) {
                    c.beginPath()
                    c.ellipse(x.toDouble(), -6.0, 6.0, 9.0, 0.0, 0.0, 6.28)
                    c.fill()
                }
                c.strokeStyle = INK
                c.lineWidth = 6.0
                c.beginPath()
                c.moveTo(-30.0, -26.0)
                c.lineTo(-10.0, -18.0)
                c.moveTo(30.0, -26.0)
                c.lineTo(10.0, -18.0)
                c.stroke()
                c.beginPath()
                c.arc(0.0, 10.0, 11.0, 0.15, 2.99)
                c.closePath()
                c.fillStyle = 0xFFFF7AA8
                c.fill()
                c.stroke()
            }
            if (P.k == 13) {
                val Q = listOf(0xFFFF4FB0, 0xFFFFD23F, 0xFF54E98A, 0xFF46C8FF, 0xFFB37BFF, 0xFFFFFFFF)
                val left = ceilInt(o.hp / 2.0)
                val R0 = 54 + left * 14
                o.r = R0.toDouble()
                c.rotate(o.ang)
                c.scale(S, S)
                R(0.0, 0.0, R0.toDouble())
                both(Q[left % 6], 13.0)
                for (i in left - 1 downTo 1) {
                    c.fillStyle = Q[i % 6]
                    R(0.0, 0.0, (40 + i * 14).toDouble())
                    c.fill()
                }
                c.fillStyle = 0xFF2A49C8
                R(0.0, 0.0, 47.0)
                c.fill()
                if (o.hp % 2 != 0) {
                    c.strokeStyle = INK
                    c.lineWidth = 6.0
                    c.beginPath()
                    c.moveTo(R0 * 0.9, -20.0)
                    c.lineTo(R0 * 0.62, 6.0)
                    c.lineTo(R0 * 0.78, 26.0)
                    c.moveTo(-R0 * 0.9, 16.0)
                    c.lineTo(-R0 * 0.66, -8.0)
                    c.stroke()
                }
                c.rotate(-o.ang)
                c.fillStyle = INK
                c.fillStyle = 0xFFFFE14D
                for (x in listOf(-18, 18)) {
                    c.beginPath()
                    c.ellipse(x.toDouble(), -8.0, 9.0, 11.0, 0.0, 0.0, 6.28)
                    c.fill()
                }
                c.fillStyle = INK
                for (x in listOf(-16, 16)) {
                    R(x.toDouble(), -6.0, 4.5)
                    c.fill()
                }
                c.lineWidth = 6.0
                c.strokeStyle = INK
                c.beginPath()
                c.moveTo(-32.0, -26.0)
                c.lineTo(-10.0, -17.0)
                c.moveTo(32.0, -26.0)
                c.lineTo(10.0, -17.0)
                c.stroke()
                c.beginPath()
                c.arc(0.0, 12.0, 17.0, 0.2, 2.94)
                c.closePath()
                c.fillStyle = 0xFFFFFFFF
                c.fill()
                c.lineWidth = 5.0
                c.stroke()
                c.fillStyle = 0x99FFFFFF
                c.beginPath()
                c.ellipse(-R0 * 0.5, -R0 * 0.62, 20.0, 9.0, -0.7, 0.0, 6.28)
                c.fill()
            }
            if (P.k == 14) {
                val u = min(1.0, o.a * 3)
                c.translate(0.0, -(1 - u) * 320)
                c.scale(S, S)
                fun block() {
                    c.beginPath()
                    c.moveTo(-50.0, -68.0)
                    c.quadraticCurveTo(0.0, -78.0, 50.0, -68.0)
                    c.quadraticCurveTo(70.0, -66.0, 70.0, -46.0)
                    c.quadraticCurveTo(78.0, 0.0, 68.0, 48.0)
                    c.quadraticCurveTo(66.0, 68.0, 46.0, 68.0)
                    c.quadraticCurveTo(0.0, 76.0, -46.0, 68.0)
                    c.quadraticCurveTo(-68.0, 66.0, -68.0, 46.0)
                    c.quadraticCurveTo(-76.0, 0.0, -70.0, -46.0)
                    c.quadraticCurveTo(-70.0, -66.0, -50.0, -68.0)
                    c.closePath()
                }
                c.globalAlpha = 0.72
                block()
                both(0xFFBDEFFF, 10.0)
                c.globalAlpha = 1.0
                c.fillStyle = 0xFFA3E635
                c.beginPath()
                c.moveTo(-62.0, -62.0)
                c.quadraticCurveTo(0.0, -86.0, 62.0, -62.0)
                c.quadraticCurveTo(58.0, -30.0, 44.0, -48.0)
                c.quadraticCurveTo(26.0, -12.0, 10.0, -52.0)
                c.quadraticCurveTo(-8.0, -28.0, -24.0, -52.0)
                c.quadraticCurveTo(-44.0, -20.0, -62.0, -62.0)
                c.closePath()
                c.fill()
                c.fillStyle = 0xD9FFFFFF
                c.beginPath()
                c.ellipse(-38.0, -8.0, 10.0, 26.0, 0.2, 0.0, 6.28)
                c.fill()
                // One crack for every tap.
                c.strokeStyle = INK
                c.lineWidth = 6.0
                if (o.hp < 3) {
                    c.beginPath()
                    c.moveTo(56.0, -40.0)
                    c.lineTo(16.0, -14.0)
                    c.lineTo(32.0, 8.0)
                    c.lineTo(-4.0, 30.0)
                    c.stroke()
                }
                if (o.hp < 2) {
                    c.beginPath()
                    c.moveTo(-58.0, 30.0)
                    c.lineTo(-20.0, 14.0)
                    c.lineTo(-30.0, -6.0)
                    c.lineTo(-2.0, -28.0)
                    c.moveTo(-20.0, 14.0)
                    c.lineTo(6.0, 54.0)
                    c.stroke()
                }
            }
            c.restore()
            if (!(P.k in listOf(0, 1, 6, 8, 10, 11, 14))) {
                c.strokeStyle = 0xE6FFFFFF
                c.lineWidth = 5.0
                c.setLineDash(16.0, 13.0)
                c.lineDashOffset = -g.t * 40
                R(o.x, o.y, o.r + 17 + sin(g.t * 9) * 4)
                c.stroke()
                c.setLineDash()
            }
        }
    }
    if (g.peek != null && g.peek!!.up > 0.5 && !g.peek!!.hit) {
        c.strokeStyle = 0xFFFFD76A
        c.lineWidth = 9.0
        c.setLineDash(20.0, 15.0)
        c.lineDashOffset = -g.t * 50
        R(b.x, b.y - BS * 0.2, BS * 0.23 + sin(g.t * 10) * 7)
        c.stroke()
        c.setLineDash()
    }
    if (g.pw?.k == 2 && g.pw!!.x != 0.0) {
        val z = zone()
        for (i in listOf(z, if (z == 2) 0 else 2)) {
            val p = tooth(i)
            val x0 = p.x + (if (i < 3) 44 else -44) * p.s
            val y0 = p.y + 10
            val A = atan2(g.pw!!.y - y0, g.pw!!.x - x0)
            val nx = -sin(A)
            val ny = cos(A)
            g.teeth[i].a = A
            g.teeth[i].flash = 0.8
            listOf(0xFFFF5A6E, 0xFFFFA23D, 0xFFFFE14D, 0xFF54E98A, 0xFF5FBAFF, 0xFFB46BFF).forEachIndexed { k, q ->
                val d = (k - 2.5) * 8
                val w = sin(g.t * 20 + k) * 3
                c.strokeStyle = q
                c.lineWidth = 9.0
                c.lineCap = "round"
                c.beginPath()
                c.moveTo(x0 + cos(A) * 90 + nx * d * 0.6, y0 + sin(A) * 90 + ny * d * 0.6)
                c.lineTo(g.pw!!.x + nx * (d + w), g.pw!!.y + ny * (d + w))
                c.stroke()
            }
            c.fillStyle = 0xFFFFFFFF
            R(g.pw!!.x, g.pw!!.y, 34 + random() * 12)
            c.fill()
        }
    }
    if (g.pu != null) {
        val q = g.pu!!
        val r = 62 + sin(g.t * 6) * 4
        c.save()
        c.translate(q.x, q.y)
        R(0.0, 0.0, r)
        both(0xFF7A3DF0, 10.0)
        c.strokeStyle = 0xFFFFE14D
        c.lineWidth = 7.0
        R(0.0, 0.0, r - 7)
        c.stroke()
        c.lineWidth = 6.0
        c.strokeStyle = INK
        if (q.k == 0) {
            for ((x, y) in listOf(doubleArrayOf(-22.0, 12.0), doubleArrayOf(22.0, 12.0), doubleArrayOf(0.0, -20.0))) {
                R(x, y, 15.0)
                both(0xFFBFF0FF, 7.0)
            }
        }
        if (q.k == 1) {
            c.rotate(-0.5)
            c.beginPath()
            c.roundRect(-32.0, -17.0, 50.0, 34.0, 8.0)
            both(0xFFFFFFFF, 7.0)
            c.fillStyle = 0xFFFF5A6E
            c.fillRect(-32.0, -5.0, 50.0, 10.0)
            c.beginPath()
            c.roundRect(18.0, -9.0, 15.0, 18.0, 3.0)
            both(0xFF54E98A, 6.0)
        }
        if (q.k == 2) {
            listOf(0xFFFF5A6E, 0xFFFFE14D, 0xFF54E98A, 0xFF5FBAFF).forEachIndexed { i, h ->
                c.strokeStyle = h
                c.lineWidth = 8.0
                c.beginPath()
                c.arc(0.0, 18.0, (38 - i * 8).toDouble(), 3.1416, 6.2832)
                c.stroke()
            }
        }
        c.restore()
        c.fillStyle = 0xD9FFFFFF
        c.beginPath()
        c.ellipse(q.x - 24, q.y - 34, 15.0, 8.0, -0.6, 0.0, 6.28)
        c.fill()
    }
    if (g.end > 0.1 && g.end < 3.6) {
        val e = g.end
        val inn = min(1.0, e / 0.7)
        val out = max(0.0, (e - 3.1) / 0.5)
        val sx = b.x + sin(e * 7.5) * BS * 0.27
        val sy = b.y - 20 + sin(e * 3.1) * BS * 0.2
        c.save()
        c.translate(sx + (1 - inn) * W + out * W, sy)
        c.rotate(-0.5 + sin(e * 7.5) * 0.1)
        c.scale(1.25, 1.25)
        c.beginPath()
        c.roundRect(60.0, -24.0, 620.0, 48.0, 24.0)
        both(0xFFFF6F91, 12.0)
        c.fillStyle = 0xFFFFA9BD
        c.beginPath()
        c.roundRect(90.0, -13.0, 500.0, 10.0, 5.0)
        c.fill()
        c.beginPath()
        c.roundRect(-92.0, -36.0, 176.0, 60.0, 24.0)
        both(0xFFFFFFFF, 12.0)
        for (i in 0 until 9) {
            c.beginPath()
            c.roundRect((-82 + i * 18).toDouble(), 22.0, 15.0, 46.0, 5.0)
            both(if (i % 2 != 0) 0xFF7FE3FF else 0xFF4AA8FF, 5.0)
        }
        c.fillStyle = 0xFFFFFFFF
        for (i in 0 until 7) {
            R((-80 + i * 26).toDouble(), 74 + sin(g.t * 20 + i) * 6, 20.0)
            c.fill()
        }
        c.fillStyle = INK
        R(-30.0, -8.0, 6.0)
        c.fill()
        R(12.0, -8.0, 6.0)
        c.fill()
        c.lineWidth = 5.0
        c.strokeStyle = INK
        c.beginPath()
        c.arc(-9.0, -4.0, 11.0, 0.2, 2.94)
        c.stroke()
        c.restore()
    }
    bubble(c)
}
