package com.littleheroes.feature.brushing.battle

import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/** The villain's picture is this large before it is stretched. */
private const val Z = 600.0

/** Strips the villain is cut into, to bend it. */
private const val STRIPS = 38

/**
 * Brings the villain's still picture to life: dirt, eyelids and a talking mouth, a body that sways
 * and leans, and arms that wave. As `rig` on the web.
 *
 * @param st which of its four pictures: well, hurt, badly hurt or clean
 */
internal fun BattleEngine.rig(m: Picture, st: Int, win: Boolean): Picture {
    val g = this.g
    val b = g.boss
    val f = FC[state.boss]
    val F = m.width / 2
    // Where a drawn villain's eyes, mouth and arms are says nothing about a parent's one.
    val isOwn = ownSheet(state.boss) != null
    val ice = g.frozen > 0
    c1.clear(Z, Z)
    val q = c1.pen
    q.drawImage(m, st % 2 * F, st / 2 * F, F, F, 0.0, 0.0, Z, Z)
    if (st < 3) muck(q)
    if (!isOwn) face(q, st)
    if (b.hit > 0.05 && !win) {
        q.isAtop = true
        q.fillStyle = rgba(255, 255, 255, b.hit * 0.3)
        q.fillRect(0.0, 0.0, Z, Z)
    }
    sway(f, st, ice, isOwn)
    wave(f, ice || isOwn, win)
    return c3
}

/** Strips across, each a little aside; the ones at the mouth and the eyes grow. */
private fun BattleEngine.sway(f: Face, st: Int, ice: Boolean, isOwn: Boolean) {
    val b = g.boss
    val T = g.t
    val e = f.s[st]
    val mouthY = e[8] / 400
    val eyeY = (e[1] + e[5]) / 800
    val mo = if (isOwn) 0.0 else mouth() * 1.5
    val wide = if (ice) 0.0 else b.flinch * 0.7 + (if (g.dizzy > 0) 0.25 else 0.0)
    val heights = DoubleArray(STRIPS) { i ->
        val v = (i + 0.5) / STRIPS
        1 + mo * exp(-sq((v - mouthY) / 0.04)) * 0.62 + wide * exp(-sq((v - eyeY) / 0.05))
    }
    val U = Z / STRIPS
    var y = max(0.0, 60 + Z - heights.sum() * U)
    c2.clear(Z + 80, Z + 60)
    val amp = if (ice) 0.0 else BOSS[state.boss].wob
    val aim = aimFor(2)
    val to = if (ice) 0.0 else if (aim != null) (aim.x - b.x) / W * 46 else sin(T * 0.6) * 9
    b.ln += (to - b.ln) * 0.12
    for (i in 0 until STRIPS) {
        val k = i.toDouble() / STRIPS
        val dx = sin(T * 3.2 + k * 5) * amp * k + b.ln * (1 - k) +
            sin(T * 4.4 + k * 9) * (if (ice) 0.0 else f.t) * max(0.0, 1 - k * 3.2)
        c2.pen.drawImage(c1, 0.0, k * Z, Z, U, 40 + dx, y, Z, heights[i] * U + 1)
        y += heights[i] * U
    }
}

/** Slices down, slanted at the sides, so the arms go up and down. */
private fun BattleEngine.wave(f: Face, ice: Boolean, win: Boolean) {
    val T = g.t
    c3.clear(Z + 80, Z + 160)
    val th = f.a[1]
    val am = if (ice) 0.0 else f.a[0]
    val x0 = 40.0
    val up = if (ice) 0.0 else g.boss.arm * 70 * min(1.0, am / 9) + (if (win || g.end > 3.3) 26 else 0) * min(1.0, am / 9)
    fun lift(x: Double): Double {
        val u = (x - x0) / Z - 0.5
        val w = ease((abs(u) - th) / (0.5 - th))
        return -w * (up + sin(T * (if (win) 7.0 else 2.7) + (if (u > 0) 1.9 else 0.0)) * am * (if (win) 1.6 else 1.0))
    }
    val left = x0 + (0.5 - th) * Z
    val right = x0 + (0.5 + th) * Z
    val cuts = DoubleArray(18) { if (it < 9) left * it / 8 else right + (Z + 80 - right) * (it - 9) / 8 }
    for (i in 0 until cuts.lastIndex) {
        val from = cuts[i]
        val wide = cuts[i + 1] - from
        val d0 = lift(from)
        c3.pen.setTransform(1.0, (lift(cuts[i + 1]) - d0) / wide, 0.0, 1.0, from, 50 + d0)
        c3.pen.drawImage(c2, from, 0.0, wide, Z + 60, 0.0, 0.0, wide + (if (i < cuts.size - 2) 0.9 else 0.0), Z + 60)
    }
    c3.pen.setTransform(1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
}

/** Boxes for each corner of the mouth, in the order the kid brushes, and the tongue last. */
internal fun BattleEngine.findBlobs(boss: Int, solid: BooleanArray?): List<Blob> {
    fun isSolid(x: Double, y: Double) = solid == null || (x > 0 && y > 0 && x < 600 && y < 600 && solid[floorInt(y / 6) * 100 + floorInt(x / 6)])
    fun any(i: Int): Double {
        val v = sin((i + 1) * 78.233 + boss * 37.7) * 43758.5453
        return v - kotlin.math.floor(v)
    }
    val e = FC[boss].s[0]
    val boxes = listOf(
        4 to doubleArrayOf(300.0, 60.0, 210.0, 230.0), 0 to doubleArrayOf(90.0, 60.0, 210.0, 230.0),
        3 to doubleArrayOf(300.0, 300.0, 200.0, 220.0), 1 to doubleArrayOf(100.0, 300.0, 200.0, 220.0),
        2 to doubleArrayOf(190.0, e[8] * 1.5 - 40, 220.0, 110.0),
    )
    val found = mutableListOf<Blob>()
    var n = 0
    for ((z, box) in boxes) {
        val isTongue = z == 2
        val want = if (isTongue) 3 else 5
        var got = 0
        var tries = 0
        while (tries++ < 160 && got < want) {
            n += 3
            val x = box[0] + any(n) * box[2]
            val y = box[1] + any(n + 1) * box[3]
            val r = (if (isTongue) 15 else 21) + any(n + 2) * (if (isTongue) 7 else 14)
            val toEyes = min(hypot(x - e[0] * 1.5, y - e[1] * 1.5), hypot(x - e[4] * 1.5, y - e[5] * 1.5))
            if (toEyes < 46 + r) continue
            if (!isTongue && abs(y - e[8] * 1.5) < 34 + r && abs(x - 300) < 110) continue
            val fits = isSolid(x, y) && isSolid(x - r * 0.7, y) && isSolid(x + r * 0.7, y) && isSolid(x, y - r * 0.5) && isSolid(x, y + r)
            if (!fits || found.any { it.z == z && hypot(it.x - x, it.y - y) < (it.r + r) * 1.45 }) continue
            found += Blob(z, x, y, r, got++, want)
        }
    }
    for (o in found) o.n = found.count { it.z == o.z }
    return found
}
