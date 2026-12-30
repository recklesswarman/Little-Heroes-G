@file:Suppress("LocalVariableName", "NAME_SHADOWING") // The names of the web's engine.

package com.littleheroes.feature.brushing.battle

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

internal fun BattleEngine.usePow(i: Int) {
    val g = this.g
    val t = g.teeth[i]
    if (g.tp != null) {
        g.tq = i
        t.jump = 1.0
        word("Next!", tooth(i).x, tooth(i).y - 120, TC[i], 44.0)
        return
    }
    if (g.peek != null || g.sp?.k == 6) {
        word("Find it first!", W / 2, H * 0.3, 0xFFFFFFFF, 64.0)
        return
    }
    t.pow = 0.0
    t.tag = 0.0
    t.goo = 0.0
    t.jump = 1.0
    g.tq = -1
    g.tp = WarriorPower(i = i, t = 0.0, n = 0, d = doubleArrayOf(4.2, 3.6, 3.2, 3.2, 4.0)[i], x = tooth(i).x, y = tooth(i).y)
    g.used = g.used + 1
    word(TN[i] + ": " + TP[i], W / 2, H * 0.3, TC[i], 76.0)
    say("t", "g" + i, 3)
    fx(if (i == 1) "whoosh" else "power", 0.6)
    pop(tooth(i).x, tooth(i).y - 30, listOf(TC[i], 0xFFFFFFFF), 30, 420.0)
    if (g.shell > 0) {
        g.shell = 0.01
    }
    if (i == 0) {
        g.frozen = 4.2
        g.boss.m = ""
        for (c in g.candy) {
            burst(c)
        }
        for (q in g.bugs) {
            q.hp = 0
            squash(q)
        }
    }
    if (i == 4) {
        g.boss.m = ""
    }
}

internal fun BattleEngine.powStep(dt: Double) {
    val g = this.g
    val b = g.boss
    val P = g.tp
    val z = zone()
    val busy = g.peek != null || g.sp?.k == 6
    for (t in g.teeth) {
        val was = t.pow
        if (g.brushing && !(P != null && P.i == t.i)) {
            t.pow = min(100.0, t.pow + dt * DF.load * (1.1 + (if (t.i == z) 3 else 0)))
        }
        if (t.pow >= 100) {
            t.tag += dt
            if (was < 100) {
                t.jump = 1.0
                fx("bounce", 0.4)
                if (!g.told) {
                    g.told = true
                    say("rex", "qw", 2)
                } else {
                    say("t", "r" + t.i, 1)
                }
            }
        }
    }
    if (P == null && !busy && g.sec > 4) {
        if (g.tq >= 0 && g.teeth[g.tq].pow >= 100) {
            usePow(g.tq)
        } else {
            val t = g.teeth.find { q -> q.pow >= 100 && q.tag > DF.auto + q.i }
            if (t != null && g.dizzy == 0.0) {
                usePow(t.i)
            }
        }
    }
    g.frozen = max(0.0, g.frozen - dt)
    if (P == null) {
        return
    }
    val o = P.t
    P.t += dt
    val p = tooth(P.i)
    fun at(q: Double) = o < q && P.t >= q
    fun wipe(x: Double, y: Double, d: Double) {
        for (c in g.candy) {
            if (!c.dead && hypot(c.x - x, c.y - y) < d) {
                burst(c)
            }
        }
        for (q in g.bugs) {
            if (q.hp > 0 && hypot(q.x - x, q.y - y) < d) {
                q.hp = 0
                squash(q)
            }
        }
        if (g.sp != null) {
            for (q in g.sp!!.I) {
                if (!q.dead && q.a >= 0 && hypot(q.x - x, q.y - y) < d) {
                    spHit(q, true)
                    break
                }
            }
        }
    }
    g.next = max(g.next, 1.8)
    if (P.i == 0 && at(4.0)) {
        fx("smash", 0.7)
        g.shake = 0.6
        pop(b.x, b.y, listOf(0xFFFFFFFF, 0xFFC8F1FF, 0xFF7FD0FF), 80, 620.0)
        hurt(b.x, b.y, true)
    }
    if (P.i == 1) {
        val u = P.t / P.d
        P.x = W * (0.5 - 0.42 * cos(u * 9.42))
        P.y = TY - 110 - sin(u * 3.14) * H * 0.16
        if (floorInt(o * 8) != floorInt(P.t * 8)) {
            wipe(P.x, P.y - 90, 190.0)
            pop(P.x, P.y - random() * 200, listOf(0xFFB8FFD6, 0xFF54E98A, 0xFFFFFFFF), 4, 300.0)
            for (t in g.teeth) {
                if (abs(tooth(t.i).x - P.x) < 80) {
                    t.goo = 0.0
                }
            }
            if (abs(P.x - b.x) < BS * 0.3 && g.sp == null) {
                hurt(P.x, P.y - 180, true)
                if (!P.sp && b.m.isEmpty()) {
                    P.sp = true
                    act("spin", 0.9)
                    fx("whoosh", 0.5)
                }
            }
        }
    }
    if (P.i == 2 && P.t > 0.5 && P.t < 2.9 && floorInt(o * 3.2) != floorInt(P.t * 3.2)) {
        for (t in g.teeth) {
            t.goo = 0.0
            t.jump = max(t.jump, 0.5)
            fire(t.i, true)
        }
        fx("cannon", 0.5, 0.2)
        g.shake = 0.25
        wipe(b.x, b.y, 330.0)
    }
    if (P.i == 3) {
        if (P.n < 5 && P.t > 0.15 + P.n * 0.28) {
            P.R.add(Rocket(x = p.x + (P.n - 2) * 20, y = p.y - 60, a = -1.57 + (P.n - 2) * 0.5, k = P.n, t = 0.0))
            P.n++
            fx("whoosh", 0.5, 0.05)
        }
        for (q in P.R) {
            q.t += dt
            val c = rocketGoal()
            val A = atan2(c.y - q.y, c.x - q.x)
            val D = atan2(sin(A - q.a), cos(A - q.a))
            q.a += D * min(1.0, dt * (2.2 + q.t * 5))
            q.x += cos(q.a) * 620 * dt
            q.y += sin(q.a) * 620 * dt
            if (random() < 0.6) {
                pop(q.x - cos(q.a) * 60, q.y - sin(q.a) * 60, listOf(0xFFFFD76A, 0xFFFF8A4A, 0xFFFFFFFF), 1, 90.0)
            }
            if (hypot(c.x - q.x, c.y - q.y) < 80 || q.t > 2.4) {
                q.dead = true
                fx("blast", 0.45, 0.08)
                g.shake = 0.4
                pop(q.x, q.y, listOf(0xFFFFFFFF, 0xFFBFEFFF, 0xFFFF8A7A, 0xFFFFD76A), 26, 460.0)
                wipe(q.x, q.y, 140.0)
                if (g.sp == null) {
                    hurt(q.x, q.y, true)
                }
            }
        }
        P.R.keep { q -> !q.dead }
    }
    if (P.i == 4) {
        if (at(0.55)) {
            fx("jelly", 0.6)
            say("v", "hurt", 1)
        }
        for (q in doubleArrayOf(1.3, 2.1, 2.9)) {
            if (at(q)) {
                g.teeth[4].jump = 1.0
                fx("bounce", 0.6)
                hurt(b.x, b.y + 40, true)
                P.tug = 1.0
                if (g.sp != null) {
                    wipe(b.x, b.y, 900.0)
                }
            }
        }
        P.tug = max(0.0, P.tug - dt * 3)
        if (at(3.6)) {
            act("spin", 0.8)
            fx("whoosh", 0.6)
            pop(b.x, b.y, listOf(0xFFC98BFF, 0xFFFFFFFF), 40, 520.0)
            hurt(b.x, b.y, true)
        }
    }
    if (P.t >= P.d) {
        g.tp = null
    }
}

internal fun BattleEngine.helper(k: Int) {
    val g = this.g
    g.hp = Helper(k = k, t = 0.0, b = g.sur.pal)
    word(if (k == 3) "A friend is back!" else HN[k], W / 2, H * 0.3, 0xFFFFD76A, 80.0)
    say("rex", if (k == 3) "pal" else "qh" + k, 3)
    fx("power", 0.5)
}

internal fun BattleEngine.helpStep(dt: Double) {
    val g = this.g
    val b = g.boss
    val S = g.sur
    if (S.help >= 0 && g.hp == null && !S.done && g.sec < S.at && g.sec > 14 && g.peek == null && g.sp == null && g.tp == null && g.dizzy == 0.0) {
        S.done = true
        helper(S.help)
    }
    val P = g.hp
    if (P == null) {
        return
    }
    if (P.k == 3) {
        palStep(dt)
        return
    }
    val o = P.t
    P.t += dt
    val u = P.t / 5
    fun at(q: Double) = o < q && P.t >= q
    g.next = max(g.next, 1.6)
    if (P.k == 0) {
        P.x = -120 + (W + 240) * u
        P.y = TY - 262 + sin(P.t * 3) * 26
        for (t in g.teeth) {
            if (!P.done[t.i] && P.x > tooth(t.i).x) {
                P.done[t.i] = true
                t.pow = 100.0
                t.goo = 0.0
                t.jump = 1.0
                fx("pop", 0.5)
                pop(tooth(t.i).x, tooth(t.i).y - 60, listOf(0xFFFFD76A, 0xFFFFFFFF, 0xFFFF9CCF), 20, 300.0)
            }
        }
        if (random() < 0.7) {
            pop(P.x - 40, P.y + 50, listOf(0xFFFFD76A, 0xFFFFFFFF, 0xFFFF9CCF), 1, 70.0)
        }
    }
    if (P.k == 1) {
        P.x = W * (if (W > H) 0.24 else 0.2)
        P.y = TY + 60 - sin(min(1.0, u) * 3.14) * (if (W > H) 300 else 360)
        if (at(1.2)) {
            fx("blast", 0.7)
        }
        if (P.t > 1.2 && P.t < 3.6 && floorInt(o * 5) != floorInt(P.t * 5)) {
            hurt(b.x + (random() - 0.5) * 160, b.y + (random() - 0.5) * 160, true)
            for (t in g.teeth) {
                t.goo = 0.0
            }
            for (c in g.candy) {
                burst(c)
            }
            for (q in g.bugs) {
                q.hp = 0
                squash(q)
            }
        }
    }
    if (P.k == 2) {
        P.x = -160 + (W + 320) * min(1.0, u * 1.25)
        P.y = b.y + 60 - abs(sin(P.t * 5)) * 60
        if (abs(P.x - b.x) < BS * 0.3 && floorInt(o * 7) != floorInt(P.t * 7)) {
            hurt(P.x, P.y - 20, true)
            if (!P.hit) {
                P.hit = true
                g.shake = 0.7
                fx("slam", 0.6)
                act("spin", 0.9)
            }
        }
    }
    if (P.t >= 5) {
        g.hp = null
    }
}

internal fun BattleEngine.palStep(dt: Double) {
    val g = this.g
    val P = g.hp ?: return
    val b = g.boss
    val o = P.t
    P.t += dt
    val t = P.t
    fun at(q: Double) = o < q && t >= q
    val sx = W * (if (W > H) 0.17 else 0.2)
    val sy = if (W > H) TY - 220 else TY - 300
    g.next = max(g.next, 1.6)
    if (at(0.05)) {
        fx("bounce", 0.5)
    }
    if (t < 1) {
        P.x = -180 + (sx + 180) * ease(t)
        P.y = sy - abs(sin(t * 6.283)) * 90
    } else if (t < 5) {
        P.x = sx
        P.y = sy - abs(sin(t * 6)) * 24
    } else if (t < 5.7) {
        val u = (t - 5) / 0.7
        P.x = sx + (b.x - sx) * u
        P.y = sy + (b.y - BS * 0.34 - sy) * u - sin(u * 3.1416) * 190
    } else {
        val u = (t - 5.7) / 1
        P.x = b.x + (W + 220 - b.x) * u
        P.y = b.y - BS * 0.34 - sin(u * 3.1416) * 160 + u * 120
    }
    if (at(1.5)) {
        P.said = true
        say("p", "pal" + P.b + "_", 3)
    }
    for (i in 0 until 6) {
        if (at(2.9 + i * 0.33)) {
            P.B.add(Gift(x = P.x + 60, y = P.y, t = 0.0, x0 = P.x + 60, y0 = P.y))
            P.hop = true
            fx("w" + i % 5, 0.5)
        }
    }
    for (q in P.B) {
        q.t += dt / 0.55
        val u = min(1.0, q.t)
        q.x = q.x0 + (b.x - q.x0) * u
        q.y = q.y0 + (b.y - 20 - q.y0) * u - sin(u * 3.1416) * 120
        if (u >= 1) {
            q.dead = true
            hurt(q.x, q.y, true)
            splat(q.x, q.y, 80.0, BOSS[P.b].sky[2])
            for (c in g.candy) {
                burst(c)
            }
        }
    }
    P.B.keep { q -> !q.dead }
    if (at(5.68)) {
        g.shake = 0.8
        fx("slam", 0.7)
        b.jv = b.jv + 5
        hurt(b.x, b.y - BS * 0.3, true)
        word("Bonk!", b.x, b.y - BS * 0.34, 0xFFFFD76A, 60.0)
    }
    if (t > 6.7) {
        g.hp = null
    }
}

internal fun BattleEngine.fire(i: Int, big: Boolean = false) {
    val g = this.g
    val t = g.teeth[i]
    if (t.goo > 0 || g.shots.size > 40) {
        return
    }
    val p = tooth(i)
    val b = g.boss
    val bug = g.bugs.find { q -> q.x > 60 && q.x < W - 60 }
    val sp = if (g.star > 0 && g.vol % 4 == 1) starAt() else null
    val to = aimFor(i) ?: sp ?: (if (g.candy.isNotEmpty() && g.up == 0.0) Spot(x = g.candy[0].x, y = g.candy[0].y) else if (bug != null && i != 2 && g.vol % 3 == 0) Spot(x = bug.x, y = bug.y) else Spot(x = b.x + (random() - 0.5) * BS * 0.3, y = b.y + (random() - 0.55) * BS * 0.35))
    val a = atan2(to.y - (p.y + 22), to.x - p.x - (if (i < 3) 44 else -44) * p.s)
    t.rec = 1.0
    t.flash = 1.0
    t.a = a
    val v = 840
    if (random() < 0.5) {
        pop(p.x + ((if (i < 3) 44 else -44) + cos(a) * 96) * p.s, p.y + (22 + sin(a) * 96) * p.s, listOf(0xFFFFFFFF, TC[i]), 2, 120.0)
    }
    g.shots.add(Shot(x = p.x + ((if (i < 3) 44 else -44) + cos(a) * 88) * p.s, y = p.y + (22 + sin(a) * 88) * p.s, vx = cos(a) * v, vy = sin(a) * v, r = if (big) 31.0 else 21.0, big = big, a = 0.0, i = i))
    val PW = g.pw
    if (PW != null && PW.k == 0) {
        for (d in doubleArrayOf(-0.17, 0.17)) {
            g.shots.add(g.shots[g.shots.size - 1].copy(vx = cos(a + d) * v, vy = sin(a + d) * v))
        }
    }
    if (PW != null && PW.k == 1 && i == 2) {
        val last = g.shots[g.shots.size - 1]
        last.r = 46.0
        last.big = true
        last.can = true
        fx("cannon", 0.6)
    }
    fx("w" + i, 0.2, 0.07)
}

internal fun BattleEngine.volley() {
    val g = this.g
    g.vol = g.vol + 1
    if (g.peek != null || g.sp?.k == 6) {
        if (g.vol % 3 != 0) {
            return
        }
    }
    if (g.pw?.k == 1 && g.vol % 2 != 0) {
        fire(2, true)
    }
    fire(zone())
    fire(g.vol * 3 % 5)
    if (g.vol % 2 != 0) {
        fire((g.vol * 2 + 1) % 5)
    }
    if (g.vol % 4 == 0) {
        fire(2, true)
    }
}

internal fun BattleEngine.mega(a: Aim) {
    val g = this.g
    val i = if (state.duo) if (a.side != 0) 3 else 1 else 2
    val p = tooth(i)
    val A = atan2(a.ty - p.y + 60, a.tx - p.x)
    g.teeth[i].a = A
    g.teeth[i].jump = 1.0
    g.teeth[i].flash = 1.0
    g.teeth[i].rec = 1.0
    g.shots.add(Shot(x = p.x + cos(A) * 90, y = p.y - 30 + sin(A) * 90, vx = cos(A) * 720, vy = sin(A) * 720, r = 74.0, big = true, mega = true, a = 0.0, i = i))
    g.megas = g.megas + 1
    fx("cannon", 0.7)
    g.shake = max(g.shake, 0.3)
    if (g.megas % 4 == 1) {
        say("rex", "mega", 2)
    }
}

internal fun BattleEngine.megaHit(o: Shot) {
    val g = this.g
    val b = g.boss
    for (c in g.candy) {
        if (!c.dead && hypot(c.x - o.x, c.y - o.y) < 130) {
            burst(c)
        }
    }
    for (q in g.bugs) {
        if (q.hp > 0 && hypot(q.x - o.x, q.y - o.y) < 120) {
            q.hp = 0
            squash(q)
        }
    }
    if (g.sp != null) {
        for (q in g.sp!!.I) {
            if (!q.dead && q.a >= 0 && q.mg != o && hypot(q.x - o.x, q.y - o.y) < 110 + q.r) {
                q.mg = o
                spHit(q, true)
                if (g.sp != null && !q.dead) {
                    spHit(q, true)
                }
            }
        }
    }
    val hid = g.sp?.k == 6 || g.peek != null && g.peek!!.up < 0.5
    if (!hid && hypot(o.x - b.x, o.y - b.y) < BS * 0.27) {
        o.dead = true
        fx("mega", 0.8)
        g.shake = max(g.shake, 0.7)
        pop(o.x, o.y, listOf(0xFFFFFFFF, 0xFFBFEFFF, 0xFF7FD8FF, TC[o.i]), 46, 620.0)
        splat(o.x, o.y, 130.0, TC[o.i])
        word("Mega bubble!", o.x, o.y - 90, 0xFFFFFFFF, 58.0)
        if (g.shell > 0) {
            g.shell = max(0.05, g.shell - 4)
            g.shellHit = 1.0
        } else {
            hurt(o.x, o.y, true)
            b.jv = b.jv + 5
        }
    }
    if (o.x < -90 || o.x > W + 90 || o.y < -90 || o.y > H + 90) {
        o.dead = true
    }
}

internal fun BattleEngine.aimFor(i: Int): Placed? {
    val g = this.g
    val A = g.A
    if (A.size == 0) {
        return null
    }
    val a = if (state.duo && i != 2) A.find { q -> q.side == (if (i > 2) 1 else 0) } else A[0]
    return if (a != null) Spot(x = a.tx, y = a.ty) else null
}

internal fun BattleEngine.aimStep(dt: Double) {
    val g = this.g
    if (g.A.isEmpty()) {
        return
    }
    for (a in g.A) {
        var m = 120.0
        var L: Placed? = null
        fun see(o: Placed, r: Double = 0.0) {
            val d = hypot(o.x - a.x, o.y - a.y)
            if (d < m + r * 0.5) {
                m = d
                L = o
            }
        }
        for (c in g.candy) {
            if (!c.dead && !c.back && c.a > 0) {
                see(c)
            }
        }
        for (q in g.bugs) {
            if (q.hp > 0 && q.x > 20 && q.x < W - 20) {
                see(q)
            }
        }
        if (g.sp != null && g.sp!!.k != 6) {
            for (o in g.sp!!.I) {
                if (!o.dead && o.a > 0) {
                    see(o, o.r)
                }
            }
        }
        if (L != null && L != a.lk) {
            fx("lock", 0.5, 0.12)
        }
        a.lk = L
        val T = L ?: a
        val f = min(1.0, dt * 18)
        a.tx += (T.x - a.tx) * f
        a.ty += (T.y - a.ty) * f
        val was = a.ld
        a.ld += dt / 1.7
        if (was < 0.35 && a.ld >= 0.35) {
            fx("load", 0.45, 0.4)
        }
        if (a.ld >= 1 && g.end == 0.0 && g.brushing) {
            a.ld = 0.0
            mega(a)
        }
    }
    g.aim = Spot(x = g.A[0].tx, y = g.A[0].ty)
}
