@file:Suppress("LocalVariableName", "NAME_SHADOWING") // The names of the web's engine.

package com.littleheroes.feature.brushing.battle

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

internal fun BattleEngine.act(m: String, d: Double) {
    val b = this.g.boss
    if (m == "roar" || m == "lunge") {
        b.arm = 1.0
    }
    b.m = m
    b.mt = 0.0
    b.md = d
}

internal fun BattleEngine.moves(dt: Double) {
    val g = this.g
    val b = g.boss
    val s = state
    var ox = 0.0
    var oy = 0.0
    var sq = 0.0
    var rot = 0.0
    var big = 0.0
    if (b.m.isNotEmpty()) {
        b.mt += dt
        val k = min(1.0, b.mt / b.md)
        val S = sin(k * 3.1416)
        if (b.m == "enter") {
            if (k < 0.4) {
                oy = -(1 - sq(k / 0.4)) * (BY + BS * 0.6)
                b.land = false
            } else {
                if (!b.land) {
                    b.land = true
                    g.shake = 1.0
                    fx("slam", 0.9)
                    pop(b.x, GY - 60, listOf(0xFFC4476B, 0xFFFFA9BD, 0xFFFFFFFF), 40, 520.0)
                    for (t in g.teeth) {
                        t.jump = 1.0
                    }
                }
                val u = (k - 0.4) / 0.6
                sq = -0.3 * exp(-u * 5) * cos(u * 16)
            }
        }
        if (b.m == "dodge") {
            ox = sin(k * 6.283) * W * 0.17 * b.dir
            oy = -abs(sin(k * 12.566)) * 54
            rot = sin(k * 6.283) * 0.16 * b.dir
        }
        if (b.m == "lunge") {
            big = S * 0.34
            oy = S * 46
        }
        if (b.m == "roar") {
            big = S * 0.14
            rot = sin(b.mt * 60) * 0.035 * S
        }
        if (b.m == "spin") {
            rot = k * 6.283
            oy = -S * 80
        }
        if (b.m == "hop") {
            oy = -abs(sin(k * 6.283)) * 70
            sq = sin(k * 12.566) * 0.08
        }
        if (b.mt >= b.md) {
            b.m = ""
        }
    }
    if (g.dizzy > 0) {
        rot += sin(g.t * 3.4) * 0.2
        ox += sin(g.t * 1.7) * 26
        oy += 16
    }
    val P = g.peek
    if (P != null) {
        P.t += dt
        val c = P.t % 1.7
        val up = if (c < 0.3) c / 0.3 else if (c < 1.25) 1.0 else max(0.0, 1 - (c - 1.25) / 0.25)
        val i = floorInt(P.t / 1.7)
        if (i != P.i) {
            P.i = i
            P.hit = false
            P.x = doubleArrayOf(-0.27, 0.02, 0.17, -0.12, 0.1)[(i + P.o) % 5] * W
            fx("whoosh", 0.3)
        }
        ox += P.x
        oy += BS * 0.56 * (1 - up * 0.72)
        P.up = up
        if (P.got >= 3) {
            g.peek = null
            say("rex", "peekwin", 3)
            stun()
        } else if (P.t > 13) {
            g.peek = null
            say("v", "taunt", 2)
        }
    }
    val en = g.en?.o
    if (en != null) {
        ox += en.x
        oy += en.y
        rot += en.r
        sq += g.en!!.o.s
    }
    if (g.end > 5 || s.view == "win") {
        rot += sin(g.t * 6) * 0.09
        ox += sin(g.t * 3) * 16
    }
    val f = min(1.0, dt * 14)
    b.ox = b.ox + (ox - b.ox) * (if (g.en != null) 1.0 else f)
    b.oy = b.oy + (oy - b.oy) * (if (g.en != null) 1.0 else f)
    b.rot = rot
    b.sq = sq
    b.big = big
}

internal fun BattleEngine.stun() {
    val g = this.g
    g.dizzy = 4.6
    g.taps = 0
    fx("stun", 0.5)
    word("Dizzy!", W / 2, H * 0.3, 0xFFFFD76A, 84.0)
    say("rex", "dizzy", 3)
    g.dz = 0.0
}

internal fun BattleEngine.special() {
    val s = state
    val g = this.g
    val k = s.boss
    val I = mutableListOf<Target>()
    say("v", "special", 3)
    g.q = Cue("rex", "s" + k, 2, g.t)
    fx("v" + k + "r", 0.5)
    act("roar", 0.9)
    if (k == 0) {
        for (i in 0 until 5) {
            I.add(Target(x = W * (0.2 + 0.6 * ((i * 0.37 + 0.1) % 1)), y = H * (if (W > H) 0.42 else 0.36) + i % 3 * H * 0.11, r = (84 + i % 2 * 24).toDouble(), hp = 3, top = 3, a = -i * 0.12))
        }
    }
    if (k == 1) {
        for (i in 0 until 4) {
            I.add(Target(x = W * (0.17 + i * 0.22), y = GY - 150, r = 66.0, hp = 3, top = 3, a = -i * 0.3))
        }
    }
    if (k == 2) {
        for (i in 0 until 5) {
            I.add(Target(i = i, x = 0.0, y = 0.0, r = 58.0, hp = 1, top = 1, a = -i * 0.8, to = (i * 2 + 1) % 5))
        }
    }
    if (k == 3) {
        for (i in 0 until 7) {
            I.add(Target(i = i, x = W * (0.12 + 0.76 * (i * 0.41 % 1)), y = -90.0, r = (56 + i % 3 * 10).toDouble(), hp = 1, top = 1, a = -i * 0.65, v = (150 + i * 6).toDouble()))
        }
    }
    if (k == 4) {
        for (i in 0 until 9) {
            I.add(Target(i = i, x = W * (0.12 + 0.76 * (i * 0.39 % 1)), y = H + 60, r = (44 + i % 3 * 13).toDouble(), hp = 1, top = 1, a = -i * 0.4))
        }
    }
    if (k == 5) {
        I.add(Target(x = -150.0, y = BY + 80, r = 132.0, hp = 9, top = 9, a = 0.0))
    }
    if (k == 6) {
        val o = floorInt(random() * 3)
        for (i in 0 until 3) {
            I.add(Target(i = i, x = W * (0.22 + i * 0.28), y = BY + 20, r = 118.0, hp = 1, top = 1, a = 0.0, real = i == o))
        }
    }
    if (k == 7) {
        for (i in 0 until 6) {
            I.add(Target(i = i, x = g.boss.x, y = g.boss.y, r = 46.0, hp = 2, top = 2, a = 0.0))
        }
    }
    if (k == 8) {
        for (i in 0 until 16) {
            I.add(Target(i = i, x = W * (0.08 + 0.84 * (i * 0.381 % 1)), y = -60.0, r = 32.0, hp = 1, top = 1, a = -i * 0.28, v = (135 + i % 4 * 14).toDouble()))
        }
    }
    if (k == 9) {
        for (i in 0 until 9) {
            I.add(Target(i = i, x = 0.0, y = H + 80, x0 = W * (0.14 + 0.72 * (i * 0.43 % 1)), dx = (if (i % 2 != 0) -1 else 1) * W * 0.08, r = (52 + i % 3 * 9).toDouble(), hp = 1, top = 1, a = -i * 0.75))
        }
    }
    if (k == 10) {
        for (i in 0 until 5) {
            val p = tooth(i)
            I.add(Target(i = i, x = p.x, y = p.y - 26, r = 74.0, hp = 3, top = 3, a = -i * 0.22))
        }
    }
    if (k == 11) {
        for (i in 0 until 6) {
            I.add(Target(i = i, x = 0.0, y = 0.0, r = 62.0, hp = 1, top = 1, a = -i * 0.95, to = listOf(1, 3, 0, 4, 2, 1)[i]))
        }
    }
    if (k == 12) {
        for (i in 0 until 6) {
            I.add(Target(i = i, x = -120.0, y = 0.0, d = if (i % 2 != 0) -1 else 1, r = (64 + i % 3 * 10).toDouble(), hp = 1, top = 1, a = -i * 0.95))
        }
    }
    if (k == 13) {
        I.add(Target(x = W + 160, y = BY + 90, r = 138.0, hp = 12, top = 12, a = 0.0))
    }
    // Brain freeze: a block of ice drops onto every tooth, one after another.
    if (k == 14) {
        for (i in 0 until 5) {
            val p = tooth(i)
            I.add(Target(i = i, x = p.x, y = p.y - 20, r = 76.0, hp = 3, top = 3, a = -i * 0.3))
        }
    }
    g.sp = Special(k = k, I = I, t = 0.0, n = I.size, help = 3 * DF.help, lim = 17.0)
}

internal fun BattleEngine.spStep(dt: Double) {
    val g = this.g
    val P = g.sp
    val b = g.boss
    if (P == null) {
        return
    }
    if (g.frozen > 0) {
        P.I.keep { o -> !o.dead }
        return
    }
    P.t += dt
    for (o in P.I) {
        o.a += dt
        o.hit = max(0.0, o.hit - dt * 5)
        if (o.a < 0 || o.dead) {
            continue
        }
        if (P.k == 2) {
            val p = tooth(o.to)
            val u = min(1.0, o.a / 2.9)
            o.x = b.x + (p.x - b.x) * u
            o.y = b.y - 60 + (p.y - 40 - b.y + 60) * u - sin(u * 3.14) * 170
            o.ang = atan2(p.y - o.y, p.x - o.x)
            if (u >= 1) {
                oops(o, o.to)
            }
        }
        if (P.k == 3) {
            o.y += o.v * DF.fall * dt
            if (o.y > TY - 70) {
                oops(o, max(0, min(4, ((o.x - W / 2) / TX * 2 + 2).roundToInt())))
            }
        }
        if (P.k == 4) {
            o.y -= (90 + o.i * 7) * dt
            o.x += sin(o.a * 2 + o.i) * 1.3
            if (o.y < H * 0.2) {
                o.y = H * 0.8
            }
        }
        if (P.k == 5) {
            o.x += (W * 0.5 + sin(o.a * 0.9) * W * 0.3 - o.x) * min(1.0, dt * 1.6)
            o.ang = o.x / 110
        }
        if (P.k == 6) {
            val u = min(1.0, o.a / 2)
            val q = (1 - u) * 4
            o.x = W * (0.22 + o.i * 0.28) + sin(o.a * 6 + o.i * 2.1) * q * 40
            o.y = BY + 20 + sin(o.a * 2.4 + o.i) * 16
        }
        if (P.k == 7) {
            val A = o.a * 0.9 + o.i * 1.0472
            val q = min(1.0, o.a * 2)
            o.x = b.x + cos(A) * BS * 0.46 * q
            o.y = b.y + sin(A) * BS * 0.36 * q
        }
        if (P.k == 8) {
            o.y += o.v * DF.fall * dt
            o.x += sin(o.a * 3 + o.i) * 1.1
            if (o.y > TY - 60) {
                o.dead = true
                P.lost = P.lost + 1
                pop(o.x, o.y, listOf(0xFFFF8AC0, 0xFFFFD76A, 0xFF7FE3FF), 5, 160.0)
            }
        }
        if (P.k == 9) {
            val u = o.a / 2.5
            o.x = o.x0 + o.dx * u
            o.y = H + 80 - sin(min(1.0, u) * 3.1416) * H * 0.66
            o.ang = o.a * 2.4
            if (u >= 1) {
                o.dead = true
                P.lost = P.lost + 1
            }
        }
        if (P.k == 11) {
            val p = tooth(o.to)
            o.x = p.x
            o.y = p.y - 40
            o.k = min(1.0, o.a / 2.6)
            if (o.a > 2.6) {
                oops(o, o.to)
            }
        }
        if (P.k == 12) {
            val u = o.a / 4.6
            o.x = if (o.d > 0) -110 + (W + 220) * u else W + 110 - (W + 220) * u
            o.b = abs(sin(o.a * 2.7))
            o.y = TY - 40 - o.b * H * 0.24
            if (u >= 1) {
                o.dead = true
                P.lost = P.lost + 1
            }
        }
        if (P.k == 13) {
            o.x += (W * 0.5 + sin(o.a * 0.8 + 2) * W * 0.27 - o.x) * min(1.0, dt * 1.5)
            o.ang = o.x / 120
        }
    }
    P.I.keep { o -> !o.dead }
    P.help -= dt
    if (P.help <= 0 && P.I.size != 0) {
        val o = P.I.find { q -> q.a > 0.3 && (P.k != 9 || q.y < H * 0.8) && (P.k != 12 || q.x > 60 && q.x < W - 60) && (P.k != 6 || q.real && P.t > 7) }
        P.help = (if (P.k == 8) 0.3 else 0.7) * DF.help
        if (o != null) {
            val i = nearestTooth(o.x)
            val t = g.teeth[i]
            val p = tooth(i)
            t.flash = 1.0
            t.rec = 1.0
            t.a = atan2(o.y - p.y, o.x - p.x)
            spHit(o, true)
        }
    }
    if (P.I.size == 0 || P.t > P.lim) {
        val won = if (P.lost != 0) P.lost < P.n / 2.0 else P.t <= P.lim
        g.sp = null
        g.next = 5.4
        if (won) {
            say("rex", "spwin", 2)
            stun()
        } else {
            say("rex", "missed", 2)
        }
    }
}

internal fun BattleEngine.oops(o: Target, i: Int) {
    val g = this.g
    val p = tooth(i)
    o.dead = true
    g.sp!!.lost = g.sp!!.lost + 1
    g.teeth[i].goo = 1.6
    g.shake = 0.4
    fx("splat", 0.6)
    pop(p.x, p.y - 50, listOf(0xFFFF9A3D, 0xFFFFD76A, 0xFFFFFFFF), 16)
    word("Bonk!", p.x, p.y - 110, 0xFFFF9CCF, 50.0)
}

internal fun BattleEngine.spHit(o: Target, auto: Boolean = false) {
    val g = this.g
    val P = g.sp
    if (P == null || o.dead || o.a < 0) {
        return
    }
    val C = listOf(listOf(0xFFFFB03B, 0xFFFFE0A0), listOf(0xFF54E98A, 0xFF1C8F4D), listOf(0xFFFF8A3D, 0xFFFFD76A), listOf(0xFFB58ADF, 0xFF6F4A9E), listOf(0xFFA5E6FF, 0xFFFFFFFF), listOf(0xFFC98B4A, 0xFF5A3413), listOf(0xFF8FF0FF, 0xFFFFFFFF), listOf(0xFF5FE0C0, 0xFFFFD98A), listOf(0xFFFF8AC0, 0xFF7FE3FF), listOf(0xFFFFF0B0, 0xFFFFD34D), listOf(0xFFE8942A, 0xFFFFD27A), listOf(0xFFD9FF5C, 0xFFFFF27A), listOf(0xFFFFFFFF, 0xFFFFD3E4), listOf(0xFFFF5AC8, 0xFF5FF0FF), listOf(0xFFBDEFFF, 0xFFA3E635))[P.k]
    if (P.k == 6 && !o.real) {
        o.dead = true
        word("Boo!", o.x, o.y, 0xFFFFFFFF, 76.0)
        pop(o.x, o.y, C, 18)
        fx("v6r", 0.5)
        return
    }
    o.hp--
    o.hit = 1.0
    g.combo++
    if (!auto) {
        g.blast = min(100.0, g.blast + 3)
    }
    pop(o.x + (random() - 0.5) * o.r, o.y + (random() - 0.5) * o.r, C, 9, 300.0)
    fx(if (P.k == 0 || P.k == 10) "wipe" else if (P.k == 4) "pop" else "v" + P.k + "abc"[g.combo % 3], 0.6, 0.05)
    if (o.hp <= 0) {
        o.dead = true
        fx(if (P.k in listOf(0, 4, 9, 10, 12, 14)) "pop" else if (P.k == 2) "bounce" else "zap", 0.5)
        pop(o.x, o.y, C, 24, 420.0)
        word(listOf("Clean!", "Wiggle off!", "Bounce!", "Smash!", "Pop!", "Crumbs!", "Found you!", "Crack!", "Swish!", "Popped!", "Clean!", "Zing!", "Squish!", "Candy crash!", "Shatter!")[P.k], o.x, o.y - 40, 0xFFFFD76A, 50.0)
        if (P.k == 2) {
            hurt(g.boss.x, g.boss.y, true)
        }
        if (P.k == 6) {
            P.I.forEach { q ->
                q.dead = true
            }
        }
    }
}

internal fun BattleEngine.power() {
    val g = this.g
    g.pn++
    g.pu = PowerUp(k = g.pn % 3, a = 0.0, x = -70.0, y = H * 0.5)
    say("rex", "power", 2)
    fx("star", 0.35)
}

internal fun BattleEngine.getPower() {
    val g = this.g
    val P = g.pu ?: return
    g.pu = null
    g.pw = Boost(k = P.k, t = 9.0)
    fx("power", 0.6)
    pop(P.x, P.y, listOf(0xFFFFD76A, 0xFFFFFFFF, 0xFFC98BFF, 0xFF7FE3FF), 40, 460.0)
    word(listOf("Triple shot!", "Toothpaste cannon!", "Rainbow beam!")[P.k], W / 2, H * 0.3, 0xFFFFD76A, 84.0)
    say("rex", "p" + P.k, 3)
}

internal fun BattleEngine.director() {
    val g = this.g
    val b = g.boss
    val s = state
    if (g.tp != null || g.hp != null || g.frozen > 0 || g.sp != null || g.peek != null || g.dizzy > 0 || g.shell > 0 || g.star > 0) {
        g.next = max(g.next, 2.2)
        b.wind = 0.0
        return
    }
    if (g.sec < 13 || g.en != null) {
        return
    }
    if (s.duo && g.hf == null && g.sec > 18 && g.t - g.lastHF > 26) {
        five0()
        g.next = 4.0
        return
    }
    if (!g.brushing) {
        g.next = 1.0
        return
    }
    val L = listOf("candy", "dodge", "special", "power", "bugs", "lunge", "peek", "candy", "wall", "power", "dodge", "special", "star", "bugs", "candy", "peek", "power", "lunge", "special")
    val S = g.sur
    fun pick() = L[(S.off + g.evt++ * S.step) % 19]
    var k = pick()
    if (k == g.lk) {
        k = pick()
    }
    g.lk = k
    // The special attack belongs to the drawn villain (tentacles, fire swords), so a parent's villain throws candy.
    if (k == "special" && isRenamed(s.boss)) {
        k = "candy"
    }
    if (S.mood == 4 && random() < 0.3) {
        k = if (random() < 0.5) "dodge" else "peek"
    }
    if (S.mood == 2 && random() < 0.3) {
        k = "lunge"
    }
    g.next = if (S.mood == 1) 5.2 else 4.0
    if (k == "candy") {
        toss(DF.toss)
        say("rex", "candy", 2)
    }
    if (k == "bugs") {
        g.bugs.addAll(listOf(0, 1, 2, 3, 4).map { i -> bug(i) })
        say("rex", "bugs", 2)
    }
    if (k == "wall") {
        g.shell = 10.0
        fx("shield", 0.4, 0.0, 0.7)
        word("Slime wall!", W / 2, H * 0.3, 0xFF8FF0B0, 70.0)
        say("rex", "wall", 2)
    }
    if (k == "star") {
        g.star = 10.0
        g.starGot = 0
        fx("star", 0.5)
        say("rex", "star", 2)
    }
    if (k == "dodge") {
        b.dir = if (random() < 0.5) -1 else 1
        act("dodge", 1.9)
        fx("whoosh", 0.5)
        say("v", "taunt", 2)
        g.next = 2.6
    }
    if (k == "lunge") {
        act("lunge", 1.0)
        fx("v" + voiceOf(s.boss) + "r", 0.75)
        g.shake = 0.6
        for (t in g.teeth) {
            t.jump = 1.0
        }
        g.next = 2.4
        later(700.0 / 1000) {
            if (this.g == g) {
                toss(1)
            }
        }
    }
    if (k == "special") {
        special()
    }
    if (k == "peek") {
        g.peek = Peek(t = 0.0, i = -1, got = 0, o = g.evt)
        say("rex", "peek", 3)
    }
    if (k == "power") {
        power()
        g.next = 5.0
    }
    g.next *= DF.gap
}

internal fun BattleEngine.toss(n: Int) {
    val g = this.g
    val b = g.boss
    b.arm = 1.0
    for (i in 0 until n) {
        g.candy.add(Candy(sx = b.x + (if (i != 0) 90 else -60), sy = b.y - 20, x = b.x, y = b.y, to = floorInt(random() * 5), k = 0.0, a = -i * 0.35, d = 1.9 / DF.fall, e = (g.evt + i) % CANDY.size, r = random() * 6))
    }
}

internal fun BattleEngine.burst(c: Candy) {
    c.dead = true
    val g = this.g
    g.combo++
    pop(c.x, c.y, listOf(0xFFFFB961, 0xFFFF8AC0, 0xFFFFFFFF, 0xFF5FBAFF), 20, 340.0)
    word("Blocked!", c.x, c.y - 30, 0xFFFFD76A, 50.0)
    fx("zap", 0.5)
}

internal fun BattleEngine.squash(q: Bug) {
    pop(q.x, q.y, listOf(0xFFC98BFF, 0xFFFF8AC0, 0xFFFFFFFF), 14)
    word("Pop!", q.x, q.y - 44, 0xFFFFFFFF, 44.0)
    fx("pop", 0.6)
    this.g.combo++
}
