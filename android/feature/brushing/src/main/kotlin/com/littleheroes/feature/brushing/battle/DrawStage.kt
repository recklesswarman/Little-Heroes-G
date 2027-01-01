@file:Suppress("LocalVariableName", "NAME_SHADOWING") // The names of the web's engine.

package com.littleheroes.feature.brushing.battle

import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

internal fun BattleEngine.draw(c: Pen) {
    val s = state
    val g = this.g
    val b = g.boss
    val V = s.view
    val B = BOSS[s.boss]
    val win = V == "win" || g.end > 3.3
    fun R(x: Double, y: Double, r: Double) {
        c.beginPath()
        c.arc(x, y, r, 0.0, 6.2832)
    }
    if (g.shake > 0) {
        c.translate((random() - 0.5) * 22 * g.shake, (random() - 0.5) * 22 * g.shake)
    }
    val PC = PL[g.sur.place]
    val col = if (PC != null) PC.sky else if (win) listOf(0xFF0F6F63, 0xFF15897A, 0xFF8FF5D8) else B.sky
    // Every place but the plain sky is painted over all of this, and the turning rays cost a slow tablet a lot.
    if (PC == null) {
        c.fillStyle = col[0]
        c.fillRect(-20.0, -20.0, W + 40, H + 40)
        c.save()
        c.translate(b.x, b.y)
        c.rotate(g.t * 0.07)
        c.fillStyle = col[1]
        c.beginPath()
        for (i in 0 until 14) {
            c.moveTo(0.0, 0.0)
            c.arc(0.0, 0.0, 1500.0, i * 0.4488, i * 0.4488 + 0.2244)
        }
        c.fill()
        c.restore()
    }
    scenery(c, col)
    drawBack(c)
    val gl = c.createRadialGradient(b.x, b.y, 20.0, b.x, b.y, BS * 0.75)
    gl.addColorStop(0.0, col[2].alpha(0xAA))
    gl.addColorStop(1.0, col[2].alpha(0x00))
    c.fillGradient = gl
    c.fillRect(b.x - BS * 0.75, b.y - BS * 0.75, BS * 1.5, BS * 1.5)
    c.lineWidth = 3.0
    for (i in 0 until 12) {
        val x = (i * 137 + sin(g.t + i) * 24) % W
        val y = H - (g.t * (24 + i * 5) + i * 97) % (H + 60)
        val r = 9 + i % 5 * 7
        c.strokeStyle = 0x66FFFFFF
        R(x, y, r.toDouble())
        c.stroke()
        c.fillStyle = 0x8CFFFFFF
        R(x - r * 0.35, y - r * 0.35, r * 0.22)
        c.fill()
    }
    val gy = GY + PY * g.p
    gum(c, gy - 74, if (PC != null) PC.back else 0xFF8E2747, false, PC)
    if (!(s.phase == "floss" && V == "play")) {
        villain(c, win)
    } else {
        c.globalAlpha = 0.55
        villain(c, win)
        c.globalAlpha = 1.0
    }
    iceDraw(c)
    gum(c, gy - 14, if (PC != null) PC.front else 0xFFC4476B, true, PC)
    for (q in g.bugs) {
        drawBug(c, q)
    }
    for (i in listOf(0, 4, 1, 3, 2)) {
        drawTooth(c, i, win)
    }
    drawWeapon(c, win)
    if (g.up > 0 && !s.opt) {
        val a = min(1.0, g.up * 2)
        c.globalAlpha = a
        c.lineWidth = 10.0
        c.strokeStyle = 0xFFD5F6FF
        c.fillStyle = 0x4278D7FF
        c.beginPath()
        c.ellipse(W / 2, TY + 80, TX + 120, 250.0, 0.0, 3.141592653589793, 0.0)
        c.fill()
        c.stroke()
        c.lineWidth = 5.0
        c.strokeStyle = 0xCCFFFFFF
        c.beginPath()
        c.ellipse(W / 2, TY + 84, TX + 90, 220.0, 0.0, 3.5, 4.3)
        c.stroke()
        c.globalAlpha = 1.0
    }
    gleam(c)
    drawShots(c)
    if (g.star > 0 && V == "play") {
        g.starHit = max(0.0, g.starHit - 0.1)
        val p = starAt()
        val R0 = 58 + sin(g.t * 6) * 4 + g.starHit * 16
        c.save()
        c.translate(p.x, p.y)
        c.rotate(sin(g.t * 2) * 0.25)
        c.beginPath()
        for (k in 0 until 10) {
            val q = if (k % 2 != 0) R0 * 0.52 else R0
            c.lineTo(sin(k * 0.6283) * q, -cos(k * 0.6283) * q)
        }
        c.closePath()
        c.lineJoin = "round"
        c.lineWidth = 20.0
        c.strokeStyle = 0xFF0C1A26
        c.stroke()
        c.lineWidth = 9.0
        c.strokeStyle = 0xFFFFF3C4
        c.stroke()
        c.fillStyle = if (g.starHit > 0.5) 0xFFFFFFFF else 0xFFFFC83D
        c.fill()
        c.fillStyle = 0xFF0C1A26
        for (x in listOf(-13, 13)) {
            c.beginPath()
            c.ellipse(x.toDouble(), -4.0, 5.0, 8.0, 0.0, 0.0, 6.28)
            c.fill()
        }
        c.lineWidth = 5.0
        c.strokeStyle = 0xFF0C1A26
        c.lineCap = "round"
        c.beginPath()
        c.arc(0.0, 8.0, 11.0, 0.2, 2.94)
        c.stroke()
        c.restore()
    }
    for (o in g.candy) {
        if (o.a < 0 || s.opt) {
            continue
        }
        val r = if (o.back) 44.0 else 34 + 26 * o.k
        if (!o.back) {
            c.lineWidth = 7.0
            c.strokeStyle = 0xF2FF606E
            R(o.x, o.y, r + 16 + sin(g.t * 14) * 5)
            c.stroke()
        }
        val m = pic(CANDY[o.e])
        c.save()
        c.translate(o.x, o.y)
        c.rotate(o.r + o.a * 4)
        // The Slushie throws sour ice cubes instead of candy.
        if (s.boss == 14 && !isRenamed(14)) {
            val q = r * 0.85
            c.beginPath()
            c.moveTo(-q, -q * 0.6)
            c.quadraticCurveTo(-q, -q, -q * 0.6, -q)
            c.lineTo(q * 0.6, -q)
            c.quadraticCurveTo(q, -q, q, -q * 0.6)
            c.lineTo(q, q * 0.6)
            c.quadraticCurveTo(q, q, q * 0.6, q)
            c.lineTo(-q * 0.6, q)
            c.quadraticCurveTo(-q, q, -q, q * 0.6)
            c.closePath()
            c.fillStyle = 0xFFBDEFFF
            c.fill()
            c.lineWidth = 7.0
            c.strokeStyle = 0xFF0C1A26
            c.stroke()
            c.fillStyle = 0xFFA3E635
            c.beginPath()
            c.moveTo(-q, -q * 0.7)
            c.quadraticCurveTo(0.0, -q * 1.35, q, -q * 0.7)
            c.quadraticCurveTo(q * 0.6, q * 0.1, q * 0.25, -q * 0.45)
            c.quadraticCurveTo(-q * 0.2, q * 0.35, -q * 0.45, -q * 0.4)
            c.quadraticCurveTo(-q * 0.8, -q * 0.1, -q, -q * 0.7)
            c.closePath()
            c.fill()
        } else if (m.ok) {
            c.drawImage(m, -r * 1.25, -r * 1.25, r * 2.5, r * 2.5)
        }
        c.restore()
    }
    if (s.phase == "floss" && V == "play") {
        floss(c)
    }
    if (!s.opt) {
        extraDraw(c)
        palDraw(c)
        drawOver(c)
        tags(c)
        duoDraw(c)
        drawSplats(c)
        partyDraw(c)
        fiveDraw(c)
        enDraw(c)
    } else {
        bubble(c)
    }
    if (g.wave > 0) {
        val k = g.wave / 1.4
        val r = 60 + k * max(W, H) * 1.1
        for (i in 0 until 26) {
            val a = i * 0.2417 + g.t
            val x = W / 2 + cos(a) * r * 0.8
            val y = TY - 60 + sin(a) * r * 0.8
            val q = 26 + i % 4 * 14
            c.fillStyle = rgba(190, 240, 255, 0.55 * (1 - k))
            R(x, y, q.toDouble())
            c.fill()
            c.lineWidth = 4.0
            c.strokeStyle = rgba(255, 255, 255, 0.95 * (1 - k))
            c.stroke()
        }
        if (g.wave < 0.55) {
            c.fillStyle = 0xFFFFFFFF
            R(W / 2 + (b.x - W / 2) * g.wave / 0.55, TY - 60 + (b.y - TY + 60) * g.wave / 0.55, 60 + g.wave * 90)
            c.globalAlpha = 0.9
            c.fill()
            c.globalAlpha = 1.0
        }
    }
    for (o in g.fx) {
        c.globalAlpha = max(0.0, 1 - o.a / o.l)
        c.fillStyle = o.c
        R(o.x, o.y, o.r * (1 - o.a / o.l * 0.5))
        c.fill()
    }
    c.globalAlpha = 1.0
    for (o in g.conf) {
        c.save()
        c.translate(o.x, o.y)
        c.rotate(o.q + o.a * 4)
        c.fillStyle = o.c
        c.fillRect(-9.0, -6.0, 18.0, 12.0)
        c.restore()
    }
    drawAim(c)
    c.textAlign = "center"
    c.lineJoin = "round"
    for (o in g.words) {
        val k = min(1.0, o.a * 7)
        val z = o.s * (0.5 + k * 0.5 + sin(k * 3.14) * 0.25)
        c.globalAlpha = if (o.a > 0.7) (1 - o.a) / 0.3 else 1.0
        c.fontSize = z
        c.lineWidth = o.s * 0.2
        c.strokeStyle = 0xFF0C1A26
        val x = if (o.s > 60) min(max(o.x, W * 0.5), W * 0.5) else o.x
        val y = o.y - o.a * 60
        c.strokeText(o.t, x, y)
        c.fillStyle = o.c
        c.fillText(o.t, x, y)
    }
    c.globalAlpha = 1.0
}

internal fun BattleEngine.scenery(c: Pen, col: List<Long>) {
    val g = this.g
    val S = g.sur
    val k = S.place
    val T = g.t
    if (k == 0 && !S.night) {
        return
    }
    val key = k.toString() + (if (S.night) "n" else "d") + (if (g.p > 0.5) "p" else "")
    sceneLayer(key, k, col)
    c.drawImage(sv, -20.0, -20.0, sv.width, sv.height)
    fun R(x: Double, y: Double, r: Double) {
        c.beginPath()
        c.arc(x, y, r, 0.0, 6.2832)
        c.fill()
    }
    if (k == 1) {
        for (i in 0 until 7) {
            val d = if (i % 2 != 0) 1 else -1
            val x = ((d * T * (26 + i * 6) + i * 233) % (W + 200) + W + 200) % (W + 200) - 100
            val y = H * (0.2 + i * 0.137 % 0.42) + sin(T + i) * 14
            val z = 0.7 + i % 3 * 0.3
            c.save()
            c.translate(x, y)
            c.scale(d * z, z)
            c.fillStyle = listOf(0xFFFFB14A, 0xFFFF7D9C, 0xFFFFE066)[i % 3]
            c.globalAlpha = 0.85
            c.beginPath()
            c.ellipse(0.0, 0.0, 26.0, 15.0, 0.0, 0.0, 6.28)
            c.fill()
            c.beginPath()
            c.moveTo(-20.0, 0.0)
            c.lineTo(-42.0, -14 + sin(T * 9 + i) * 4)
            c.lineTo(-42.0, 14 + sin(T * 9 + i) * 4)
            c.fill()
            c.fillStyle = 0xFF12202C
            R(13.0, -4.0, 3.0)
            c.restore()
        }
    }
    if (k == 2 || S.night && k != 1) {
        c.fillStyle = 0xFFFFFFFF
        for (i in 0 until 26) {
            c.globalAlpha = 0.35 + 0.5 * abs(sin(T * 1.3 + i * 1.7))
            R(i * 197 % W, i * 89 % (H * 0.55), 1.8 + i % 3)
        }
        c.globalAlpha = 1.0
    }
    if (k == 2) {
        val a = T % 5 / 1.1
        if (a < 1) {
            val x = W * (0.15 + 0.5 * a)
            val y = H * (0.14 + 0.2 * a)
            val q = c.createLinearGradient(x - 130, y - 52, x, y)
            q.addColorStop(0.0, 0x00FFFFFF)
            q.addColorStop(1.0, 0xFFFFFFFF)
            c.strokeGradient = q
            c.lineWidth = 6.0
            c.lineCap = "round"
            c.beginPath()
            c.moveTo(x - 130, y - 52)
            c.lineTo(x, y)
            c.stroke()
        }
    }
    if (k == 3) {
        c.fillStyle = 0xE6FFFFFF
        for (i in 0 until 34) {
            R((i * 151 + sin(T * 0.9 + i) * 34 + W) % W, (T * (34 + i % 5 * 12) + i * 83) % H, 3 + i % 4 * 1.6)
        }
    }
    if (k == 4) {
        for (i in 0 until 13) {
            val a = 0.3 + 0.7 * abs(sin(T * 1.6 + i * 2))
            c.fillStyle = rgba(236, 255, 130, a)
            R(i * 173 % W + sin(T * 0.7 + i) * 44, H * (0.24 + i * 0.083 % 0.5) + cos(T * 0.9 + i) * 28, 5.0)
        }
    }
    if (k == 5) {
        for (i in 0 until 9) {
            c.save()
            c.translate((i * 167 + sin(T * 0.6 + i) * 30) % W, (T * (22 + i * 3) + i * 131) % H)
            c.rotate(T + i)
            c.fillStyle = listOf(0xFFFF8AC0, 0xFF7FE3FF, 0xFFFFD76A, 0xFFB8FFB0)[i % 4]
            c.globalAlpha = 0.8
            c.beginPath()
            c.roundRect(-13.0, -5.0, 26.0, 10.0, 5.0)
            c.fill()
            c.restore()
        }
    }
    c.globalAlpha = 1.0
}

internal fun BattleEngine.paint(q: Pen, k: Int, night: Boolean, col: List<Long>, gy: Double) {
    fun rnd(i: Int) = (sin(i * 91.7) * 4375.85 % 1 + 1) % 1
    fun R(x: Double, y: Double, r: Double) {
        q.beginPath()
        q.arc(x, y, r, 0.0, 6.2832)
        q.fill()
    }
    fun lg(a: Long, b: Long) {
        val m = q.createLinearGradient(0.0, 0.0, 0.0, gy)
        m.addColorStop(0.0, a)
        m.addColorStop(1.0, b)
        q.fillGradient = m
        q.fillRect(-20.0, -20.0, W + 40, H + 40)
    }
    val wide = W > H
    val mx = W * (if (wide) 0.1 else 0.16)
    val my = H * (if (wide) 0.42 else 0.37)
    val base = gy - 60
    fun hill(f: Long, y: Double, h: Double, n: Int, o: Int) {
        q.fillStyle = f
        q.beginPath()
        q.moveTo(-20.0, H + 20)
        q.lineTo(-20.0, y)
        val w = (W + 40) / n
        for (i in 0 until n) {
            q.quadraticCurveTo(-20 + (i + 0.5) * w, y - h * (1 + rnd(i + o)), -20 + (i + 1) * w, y)
        }
        q.lineTo(W + 20, H + 20)
        q.fill()
    }
    fun moon() {
        q.fillStyle = 0x2EFFF4C8
        R(mx, my, 92.0)
        q.fillStyle = 0xFFFFF3C4
        R(mx, my, 54.0)
        q.fillStyle = 0x80D6BE78
        R(mx - 16, my - 12, 11.0)
        R(mx + 18, my + 14, 8.0)
        R(mx + 10, my - 24, 6.0)
    }
    fun sun() {
        q.fillStyle = 0x47FFE996
        R(mx, my, 96.0)
        q.fillStyle = 0xFFFFE27A
        R(mx, my, 54.0)
    }
    if (k == 0) {
        q.fillStyle = 0x75080C30
        q.fillRect(-20.0, -20.0, W + 40, H + 40)
        moon()
        return
    }
    if (k == 1) {
        lg(if (night) 0xFF0A3C74 else 0xFF1587BD, 0xFF083A68)
        q.fillStyle = 0x1ABEF0FF
        for (i in 0 until 6) {
            val x = W * (i * 0.2)
            q.beginPath()
            q.moveTo(x, -20.0)
            q.lineTo(x + 70, -20.0)
            q.lineTo(x - 90, gy)
            q.lineTo(x - 240, gy)
            q.fill()
        }
        hill(0xFF0B4A7C, base - 60, 90.0, 4, 1)
        hill(0xFF0C5A86, base, 70.0, 6, 7)
        q.lineCap = "round"
        for (i in 0 until 12) {
            val L = i % 2
            val x = (if (L != 0) W else 0.0) + (if (L != 0) -1 else 1) * (10 + rnd(i) * W * 0.24)
            val h = 90 + rnd(i + 5) * 190
            q.strokeStyle = listOf(0xFF1FA37A, 0xFF2FBF8A, 0xFF178A68)[i % 3]
            q.lineWidth = 17.0
            q.beginPath()
            q.moveTo(x, gy)
            q.bezierCurveTo(x + 36, gy - h * 0.4, x - 36, gy - h * 0.7, x + 14, gy - h)
            q.stroke()
        }
        for ((x, f, z) in listOf(
            Triple(W * 0.06, 0xFFFF6F91, 1.0),
            Triple(W * 0.93, 0xFFFF9A4A, 1.15),
            Triple(W * 0.19, 0xFFC98BFF, 0.7),
            Triple(W * 0.83, 0xFFFF6F91, 0.7),
        )) {
            q.strokeStyle = f
            for ((a, h) in listOf(
                doubleArrayOf(-0.6, 90.0),
                doubleArrayOf(-0.2, 130.0),
                doubleArrayOf(0.2, 118.0),
                doubleArrayOf(0.6, 84.0),
            )) {
                q.lineWidth = 26 * z
                q.beginPath()
                q.moveTo(x, gy - 10)
                q.quadraticCurveTo(x + a * 40 * z, gy - 70 * z, x + a * 110 * z, gy - 40 - h * z)
                q.stroke()
            }
        }
    }
    if (k == 2) {
        lg(0xFF120D3D, 0xFF4A2A86)
        for (i in 0 until 90) {
            q.globalAlpha = 0.3 + rnd(i) * 0.6
            q.fillStyle = 0xFFFFFFFF
            R(rnd(i + 3) * W, rnd(i + 9) * gy, 0.8 + rnd(i + 2) * 2)
        }
        q.globalAlpha = 1.0
        val px = mx + 20
        val py = my + 10
        q.fillStyle = 0xFFFFA95E
        R(px, py, 62.0)
        q.save()
        q.beginPath()
        q.arc(px, py, 62.0, 0.0, 6.28)
        q.clip()
        q.fillStyle = 0xFFFF8A4A
        q.fillRect(px - 70, py - 24, 140.0, 16.0)
        q.fillRect(px - 70, py + 14, 140.0, 22.0)
        q.fillStyle = 0x4D280C3C
        R(px + 34, py + 20, 66.0)
        q.restore()
        q.strokeStyle = 0xFFFFE0A8
        q.lineWidth = 11.0
        q.beginPath()
        q.ellipse(px, py, 108.0, 26.0, -0.3, -0.25, 3.4)
        q.stroke()
        q.fillStyle = 0xFF6FE0D0
        R(W * 0.9, H * 0.5, 34.0)
        q.fillStyle = 0xFF4BBFB0
        R(W * 0.91, H * 0.51, 12.0)
        hill(0xFF5A5288, base, 60.0, 5, 3)
        q.fillStyle = 0xFF46407A
        for (i in 0 until 8) {
            q.beginPath()
            q.ellipse(rnd(i + 20) * W, base + 6 + rnd(i) * 30, 34.0, 10.0, 0.0, 0.0, 6.28)
            q.fill()
        }
    }
    if (k == 3) {
        lg(if (night) 0xFF152A63 else 0xFF3B86CC, if (night) 0xFF3C5FA0 else 0xFF8CC4EA)
        if (night) {
            moon()
        } else {
            sun()
        }
        fun peaks(f: Long, y: Double, h: Double, n: Int, o: Int) {
            val w = (W + 40) / n
            for (i in 0 until n) {
                val x = -20 + (i + 0.5) * w
                val z = h * (0.8 + rnd(i + o) * 0.5)
                q.fillStyle = f
                q.beginPath()
                q.moveTo(x - w * 0.85, y + 60)
                q.lineTo(x, y - z)
                q.lineTo(x + w * 0.85, y + 60)
                q.fill()
                q.fillStyle = if (night) 0xFFC9D9F5 else 0xFFF4FBFF
                val a = 0.32
                q.beginPath()
                q.moveTo(x, y - z)
                q.lineTo(x + w * 0.85 * a, y - z + (z + 60) * a)
                q.lineTo(x + w * 0.12, y - z + z * 0.24)
                q.lineTo(x, y - z + z * 0.38)
                q.lineTo(x - w * 0.13, y - z + z * 0.25)
                q.lineTo(x - w * 0.85 * a, y - z + (z + 60) * a)
                q.fill()
            }
        }
        peaks(if (night) 0xFF33508C else 0xFF6BA0D0, base - 20, if (wide) 250.0 else 330.0, 4, 2)
        peaks(if (night) 0xFF26407A else 0xFF4D86BB, base, if (wide) 170.0 else 220.0, 5, 11)
        for ((x, z) in listOf(
            doubleArrayOf(0.04, 1.2),
            doubleArrayOf(0.13, 0.85),
            doubleArrayOf(0.2, 0.65),
            doubleArrayOf(0.82, 0.7),
            doubleArrayOf(0.89, 0.95),
            doubleArrayOf(0.97, 1.25),
        )) {
            for (j in 0 until 3) {
                val y = gy - 20 - j * 48 * z
                val w = (72 - j * 16) * z
                q.fillStyle = 0xFF1D5A4C
                q.beginPath()
                q.moveTo(W * x - w, y)
                q.lineTo(W * x, y - 84 * z)
                q.lineTo(W * x + w, y)
                q.fill()
                q.fillStyle = 0xFFEAF6FF
                q.beginPath()
                q.moveTo(W * x - w * 0.4, y - 50 * z)
                q.lineTo(W * x, y - 84 * z)
                q.lineTo(W * x + w * 0.4, y - 50 * z)
                q.quadraticCurveTo(W * x, y - 38 * z, W * x - w * 0.4, y - 50 * z)
                q.fill()
            }
        }
    }
    if (k == 4) {
        lg(if (night) 0xFF07302F else 0xFF1D8A63, if (night) 0xFF0D4A3A else 0xFF0F5D43)
        if (night) {
            moon()
        } else {
            sun()
        }
        hill(if (night) 0xFF0A3B34 else 0xFF14724F, base - 70, 130.0, 5, 4)
        hill(if (night) 0xFF0B4436 else 0xFF0F6243, base, 90.0, 7, 9)
        q.lineCap = "round"
        for ((x, d) in listOf(doubleArrayOf(-10.0, 1.0), doubleArrayOf(W + 10, -1.0))) {
            q.strokeStyle = 0xFF5A3A1E
            q.lineWidth = 78.0
            q.beginPath()
            q.moveTo(x, gy)
            q.quadraticCurveTo(x + d * 34, H * 0.5, x - d * 6, -20.0)
            q.stroke()
            q.strokeStyle = 0xFF74502C
            q.lineWidth = 10.0
            q.beginPath()
            q.moveTo(x + d * 18, gy)
            q.quadraticCurveTo(x + d * 48, H * 0.5, x + d * 10, -20.0)
            q.stroke()
        }
        fun leaf(x: Double, y: Double, a: Double, z: Double, f: Long) {
            q.save()
            q.translate(x, y)
            q.rotate(a)
            q.scale(z, z)
            q.fillStyle = f
            q.beginPath()
            q.moveTo(0.0, 0.0)
            q.quadraticCurveTo(70.0, -46.0, 170.0, 0.0)
            q.quadraticCurveTo(70.0, 46.0, 0.0, 0.0)
            q.fill()
            q.strokeStyle = 0x800A3C1E
            q.lineWidth = 5.0
            q.beginPath()
            q.moveTo(8.0, 0.0)
            q.lineTo(146.0, 0.0)
            q.stroke()
            q.restore()
        }
        for (i in 0 until 9) {
            leaf(-10.0, H * (0.3 + i * 0.055), -0.7 + rnd(i) * 1.5, 0.75 + rnd(i + 2) * 0.5, listOf(0xFF2F9E4A, 0xFF48B85A, 0xFF1F8440)[i % 3])
            leaf(W + 10, H * (0.38 + i * 0.05), 3.14 - 0.7 + rnd(i + 4) * 1.5, 0.75 + rnd(i + 7) * 0.5, listOf(0xFF2F9E4A, 0xFF48B85A, 0xFF1F8440)[i % 3])
        }
        q.strokeStyle = 0xFF2B7D3C
        q.lineWidth = 9.0
        for (i in 0 until 6) {
            val x = W * (0.12 + i * 0.15)
            q.beginPath()
            q.moveTo(x, -20.0)
            q.quadraticCurveTo(x + 20, 60.0, x + 6, 100 + rnd(i) * 110)
            q.stroke()
        }
    }
    if (k == 5) {
        lg(if (night) 0xFF2C1558 else 0xFFA24FC0, if (night) 0xFF5A2A7E else 0xFFFF9FD0)
        if (night) {
            moon()
        } else {
            sun()
        }
        hill(if (night) 0xFF4A2470 else 0xFFC968B8, base - 40, 90.0, 5, 6)
        fun tw(x: Double, w: Double, h: Double, f: Long, rf: Long) {
            val y = gy - h
            q.fillStyle = f
            q.fillRect(x - w / 2, y, w, h)
            q.fillStyle = 0x4DFFFFFF
            for (j in 0 until ceilInt(h / 46)) {
                q.save()
                q.beginPath()
                q.roundRect(x - w / 2, y, w, h, 0.0)
                q.clip()
                q.beginPath()
                q.moveTo(x - w / 2, y + j * 52 + 26)
                q.lineTo(x + w / 2, y + j * 52 - 8)
                q.lineTo(x + w / 2, y + j * 52 + 12)
                q.lineTo(x - w / 2, y + j * 52 + 46)
                q.fill()
                q.restore()
            }
            q.fillStyle = rf
            q.beginPath()
            q.moveTo(x - w * 0.72, y + 6)
            q.lineTo(x, y - w * 1.25)
            q.lineTo(x + w * 0.72, y + 6)
            q.fill()
            q.fillStyle = 0xFFFFF2C0
            R(x, y - w * 1.25, w * 0.13)
            q.fillStyle = if (night) 0xFFFFE27A else 0xFF6B2C5E
            q.beginPath()
            q.arc(x, y + 50, w * 0.17, 3.14, 0.0)
            q.lineTo(x + w * 0.17, y + 80)
            q.lineTo(x - w * 0.17, y + 80)
            q.fill()
        }
        val z = if (wide) 1.0 else 0.8
        tw(W * 0.05, 90 * z, 300.0, 0xFFFF8FB8, 0xFF7F4BD0)
        tw(W * 0.17, 72 * z, 220.0, 0xFFFFD08A, 0xFFE0508E)
        tw(W * 0.95, 96 * z, 320.0, 0xFF8FD8FF, 0xFFE0508E)
        tw(W * 0.84, 72 * z, 230.0, 0xFFFF8FB8, 0xFF3F8FD8)
    }
}

internal fun BattleEngine.gum(c: Pen, y: Double, f: Long, front: Boolean, PC: Place?) {
    c.fillStyle = f
    c.strokeStyle = if (PC != null) PC.edge else 0xFF3B0F20
    c.lineWidth = 6.0
    c.beginPath()
    c.moveTo(-30.0, H + 30)
    c.lineTo(-30.0, y)
    val n = if (W > H) 9 else 6
    val w = (W + 60) / n
    for (i in 0 until n) {
        c.quadraticCurveTo(-30 + (i + 0.5) * w, y - (if (front) 34 else 60), -30 + (i + 1) * w, y)
    }
    c.lineTo(W + 30, H + 30)
    c.closePath()
    c.fill()
    c.stroke()
    if (front) {
        c.fillStyle = if (PC != null) PC.hi else 0x66FFBECD
        for (i in 0 until n) {
            c.beginPath()
            c.ellipse(-30 + (i + 0.38) * w, y + 6, w * 0.17, 7.0, -0.12, 0.0, 6.28)
            c.fill()
        }
    }
}

internal fun BattleEngine.drawBack(c: Pen) {
    val g = this.g
    beams(c)
    if (g.mad > 0) {
        c.fillStyle = rgba(255, 40, 60, 0.34 * abs(sin(g.mad * 7)))
        c.fillRect(-20.0, -20.0, W + 40, H + 40)
    }
}

internal fun BattleEngine.beams(c: Pen) {
    val g = this.g
    if (!(g.end > 5 || state.view == "win")) {
        return
    }
    c.save()
    for (i in 0 until 5) {
        val x = W * (0.1 + i * 0.2)
        val a = sin(g.t * 1.3 + i * 1.4) * 0.42
        c.save()
        c.translate(x, GY)
        c.rotate(a)
        c.fillStyle = listOf(0xFFFFD76A, 0xFFFF8AC0, 0xFF7FE3FF, 0xFF8FF0B0, 0xFFC98BFF)[i].alpha(0x55)
        c.beginPath()
        c.moveTo(-14.0, 0.0)
        c.lineTo(-120.0, -H * 1.1)
        c.lineTo(120.0, -H * 1.1)
        c.lineTo(14.0, 0.0)
        c.fill()
        c.restore()
    }
    c.restore()
}
