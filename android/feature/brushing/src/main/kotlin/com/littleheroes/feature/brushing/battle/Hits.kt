@file:Suppress("LocalVariableName", "NAME_SHADOWING") // The names of the web's engine.

package com.littleheroes.feature.brushing.battle

import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

internal fun BattleEngine.bonk(x: Double, y: Double, auto: Boolean = false) {
    val g = this.g
    if (!auto) {
        g.taps = g.taps + 1
        g.blast = min(100.0, g.blast + 2)
    }
    fx("bonk", if (auto) 0.3 else 0.6, 0.04)
    word(if (auto) "Bop!" else listOf("Pow!", "Bop!", "Bonk!", "Wham!")[g.taps % 4], x + (random() - 0.5) * 160, y - 40 - random() * 90, listOf(0xFFFFD76A, 0xFF8FF5FF, 0xFFFF9CCF)[g.taps % 3], 56.0)
    hurt(x, y, true)
}

internal fun BattleEngine.poke(p: Placed): Boolean {
    val g = this.g
    val b = g.boss
    val s = state
    val near = hypot(p.x - b.x, p.y - b.y) < BS * 0.32 * (1 - PB * g.p)
    if (near && s.view == "win") {
        act("spin", 0.8)
        fx("power", 0.4)
        pop(p.x, p.y, listOf(0xFFFF8AC0, 0xFFFFD76A, 0xFFFFFFFF), 26, 380.0)
        say("v", "thanks", 1)
        return true
    }
    if (near && s.view == "ready" && p.y < TY + PY - 90) {
        act("hop", 0.8)
        fx("v" + voiceOf(s.boss) + "r", 0.5, 0.8)
        say("v", "taunt", 1)
        return true
    }
    for (i in 0 until 5) {
        val q = tooth(i)
        val go = s.view == "play" && s.phase == "brush" && g.teeth[i].pow >= 100
        if (hypot(p.x - q.x, p.y - q.y) < (if (go) 86 else 60) * q.s) {
            if (go) {
                usePow(i)
                return true
            }
            if (s.view == "ready") {
                g.teeth[i].jump = 1.0
                g.met = Met(i, g.t)
                say("t", "i" + i, 3)
                return true
            }
            if (s.view == "play") {
                word(TN[i], q.x, q.y - 110, TC[i], 44.0)
            }
            g.teeth[i].jump = 1.0
            fx("bounce", 0.4, 0.1)
            if (s.view != "play") {
                say("rex", "yay", 1)
            }
            return true
        }
    }
    return false
}

internal fun BattleEngine.tapAt(p: Placed): Boolean {
    val g = this.g
    val b = g.boss
    var hit = false
    if (fiveTap(p)) {
        return true
    }
    if (g.pu != null && hypot(p.x - g.pu!!.x, p.y - g.pu!!.y) < 100) {
        getPower()
        return true
    }
    if (g.sp != null) {
        for (o in g.sp!!.I) {
            if (!o.dead && o.a >= 0 && hypot(p.x - o.x, p.y - o.y) < o.r + 26) {
                spHit(o)
                hit = true
                if (g.sp?.k == 6) {
                    break
                }
            }
        }
    }
    if (hit) {
        return true
    }
    val P = g.peek
    if (P != null && P.up > 0.4 && !P.hit && hypot(p.x - b.x, p.y - (b.y - BS * 0.2)) < BS * 0.3) {
        P.hit = true
        P.got++
        P.t = (floorInt(P.t / 1.7) + 0.74) * 1.7
        bonk(p.x, p.y)
        word(P.got.toString() + " of 3", b.x, b.y - BS * 0.42, 0xFFFFD76A, 60.0)
        say("v", "hurt", 2)
        return true
    }
    if (g.dizzy > 0 && hypot(p.x - b.x, p.y - b.y) < BS * 0.4) {
        bonk(p.x, p.y)
        return true
    }
    return false
}

internal fun BattleEngine.hit(): Boolean {
    val g = this.g
    if (state.view != "play" || state.phase != "brush") {
        return false
    }
    val c = g.sp?.I?.find { q -> !q.dead && q.a >= 0 } ?: g.candy.find { q -> !q.back && !q.dead && q.a >= 0 } ?: g.bugs.find { q -> q.hp > 0 }
    val p = if (c != null) Spot(x = c.x, y = c.y) else if (g.star > 0) starAt() else Spot(x = g.boss.x, y = g.boss.y)
    if (tapAt(p) || poke(p)) {
        return true
    }
    sweep(p)
    volley()
    return true
}

internal fun BattleEngine.sweep(p: Placed) {
    val g = this.g
    for (c in g.candy) {
        if (!c.back && hypot(c.x - p.x, c.y - p.y) < 86) {
            burst(c)
        }
    }
    for (q in g.bugs) {
        if (q.hp > 0 && hypot(q.x - p.x, q.y - p.y) < 64) {
            q.hp = 0
            squash(q)
        }
    }
}

internal fun BattleEngine.hurt(x: Double, y: Double, big: Boolean = false) {
    val g = this.g
    val b = g.boss
    bfx(if (big) 0.6 else 0.34, if (big) 0.12 else 0.24)
    fx("sp" + g.combo % 4, 0.24, 0.16)
    splat(x, y, if (big) 74.0 else 44.0, if (big) 0xFFFFD76A else 0xFF7FE3FF)
    b.jv = b.jv + (if (big) 2.4 else 0.55)
    if (big && g.end == 0.0) {
        b.flinch = 1.0
        if (g.t - g.ouch > 7 && g.sp == null) {
            g.ouch = g.t
            say("v", "hurt", 1)
        }
    }
    b.hit = max(b.hit, if (big) 1.0 else if (b.hit > 0.1) b.hit else 0.6)
    g.combo++
    val d = if (big) 30 + floorInt(random() * 15) else 8 + floorInt(random() * 9)
    pop(x, y, listOf(0xFFFFFFFF, 0xFFBFEFFF, 0xFF7FD8FF), if (big) 16 else 7)
    b.kx = ((if (x < b.x) 9 else -9) * (if (big) 2 else 1)).toDouble()
    if (g.combo % 2 != 0 || big) {
        word((d * power).roundToInt().toString(), x + (random() - 0.5) * 60, y - 30, if (big) 0xFFFFD76A else 0xFFFFFFFF, if (big) 62.0 else 38.0)
    }
    if (random() < 0.5) {
        g.stick.add(Foam(x = (x - b.x) / BS, y = (y - b.y) / BS, r = 12 + random() * 16, a = 0.0))
        if (g.stick.size > 26) {
            g.stick.removeAt(0)
        }
    }
    if (g.combo % 50 == 0 && g.tp == null && g.hp == null) {
        word(listOf("Super brushing!", "Wow!", "Unstoppable!", "Bubble power!")[g.combo / 50 % 4], W / 2, H * 0.3, 0xFF54E98A, 74.0)
    }
}

internal fun BattleEngine.splat(x: Double, y: Double, r: Double, col: Long = 0xFF7FE3FF) {
    val g = this.g
    val L = g.sp2
    L.add(Foam(x = x, y = y, r = r, c = col, a = 0.0, q = random() * 6))
    if (L.size > 14) {
        L.removeAt(0)
    }
}

internal fun BattleEngine.word(t: String, x: Double, y: Double, c: Long = WHITE, s: Double = 46.0) {
    var x = x
    var y = y
    var s = s
    val w = this.g.words
    val m = t.length * s * 0.3 + 14
    x = max(m, min(W - m, x))
    if (s > 60) {
        for (i in w.size - 1 downTo 0) {
            if (w[i].s > 60) {
                w.removeAt(i)
            }
        }
        s = min(s, (if (W > H) 530 else 740) / (t.length * 0.6))
        s = max(60.1, s)
        if (W < H) {
            y += 84
        } else {
            y += 20
        }
    }
    w.add(Word(t = t, x = x, y = y, c = c, s = s, a = 0.0))
    if (w.size > 7) {
        w.removeAt(0)
    }
}

internal fun BattleEngine.pop(x: Double, y: Double, c: List<Long>, n: Int, sp: Double = 260.0) {
    val f = this.g.fx
    for (i in 0 until n) {
        val a = random() * 6.28
        val v = sp * (0.3 + random())
        f.add(Speck(x = x, y = y, vx = cos(a) * v, vy = sin(a) * v - 60, r = 5 + random() * 13, c = c[i % c.size], a = 0.0, l = 0.4 + random() * 0.5))
    }
    if (f.size > 220) {
        f.dropFirst(f.size - 220)
    }
}

internal fun BattleEngine.jig(dt: Double) {
    val b = this.g.boss
    b.jv = b.jv + (-b.j * 260 - b.jv * 9) * dt
    b.j = max(-0.16, min(0.16, b.j + b.jv * dt))
}

internal fun BattleEngine.useBlast(): Boolean {
    val g = this.g
    if (state.view != "play" || state.phase != "brush") {
        return false
    }
    if (g.blast < 100) {
        word("Keep brushing to fill it!", W / 2, H * 0.34, 0xFFFFFFFF, 48.0)
        return false
    }
    if (state.boss == 7 && g.shell > 0) {
        stats.armor = true
    }
    if (g.rageAt != 0.0 && g.t - g.rageAt < 6) {
        stats.burst = true
    }
    g.blast = 0.0
    g.wave = 0.01
    return true
}

internal fun BattleEngine.useShield(): Boolean {
    val g = this.g
    if (state.view != "play" || state.phase != "brush" || g.up != 0.0) {
        return false
    }
    if (g.shield < 40) {
        word("Keep brushing to fill it!", W / 2, H * 0.34, 0xFFFFFFFF, 48.0)
        return false
    }
    g.up = 5 + shieldBonus
    g.shield = 0.0
    fx("shield", 0.6, 0.0, 1.0)
    say("rex", "shield", 3)
    word("Shield up!", W / 2, H * 0.34, 0xFFA3E6FF, 70.0)
    return true
}

internal fun BattleEngine.five0() {
    val g = this.g
    g.hf = HighFive(t = 0.0, l = false, r = false)
    g.lastHF = g.t
    say("rex", "five", 3)
    fx("power", 0.4)
}

internal fun BattleEngine.handAt(d: Int): Spot {
    return Spot(x = W * (if (d != 0) 0.8 else 0.2), y = if (W > H) H * 0.52 else H * 0.63)
}

internal fun BattleEngine.fiveTap(p: Placed): Boolean {
    val F = this.g.hf
    if (F == null || F.on != 0.0) {
        return false
    }
    for (d in listOf(0, 1)) {
        val h = handAt(d)
        if (hypot(p.x - h.x, p.y - h.y) < 110) {
            if (d != 0) F.r = true else F.l = true
            fx("bounce", 0.5)
            pop(h.x, h.y, listOf(DC[d], 0xFFFFFFFF), 16, 300.0)
            return true
        }
    }
    return false
}

internal fun BattleEngine.fiveStep(dt: Double) {
    val g = this.g
    val F = g.hf
    val b = g.boss
    if (F == null) {
        return
    }
    F.t += dt
    g.next = max(g.next, 1.5)
    if (F.t > 6 && F.on == 0.0) {
        F.r = true
        F.l = true
    }
    if (F.l && F.r && F.on == 0.0) {
        F.on = 0.001
    }
    if (F.on != 0.0) {
        val p = F.on
        F.on += dt
        if (p < 0.3 && F.on >= 0.3) {
            fx("five", 0.9)
            g.shake = 1.0
            word("High five!", W / 2, H * 0.3, 0xFFFFFFFF, 96.0)
            say("rex", "fivewin", 3)
            val h = handAt(0)
            pop(W / 2, h.y, DC + listOf(0xFFFFFFFF) + listOf(0xFFFFD76A), 80, 700.0)
            splat(W / 2, h.y, 190.0, 0xFFFFD76A)
            for (t in g.teeth) {
                t.pow = min(100.0, t.pow + 45)
                t.goo = 0.0
                t.jump = 1.0
            }
            g.blast = min(100.0, g.blast + 30)
            hurt(b.x, b.y, true)
            b.jv = b.jv + 5
            for (c in g.candy) {
                burst(c)
            }
            for (q in g.bugs) {
                q.hp = 0
                squash(q)
            }
        }
        if (F.on > 1) {
            g.hf = null
        }
    }
}

internal fun BattleEngine.flossPop(k: Int) {
    val g = this.g
    g.fk = k
    g.ft = g.t
    val x = flossX(k)
    val y = TY - 20
    later(380.0 / 1000) {
        pop(x, y, listOf(0xFF8FF0B0, 0xFFFFFFFF, 0xFF54E98A), 18)
        word("Pop!", x, y - 110, 0xFF8FF5FF, 50.0)
        fx("pop", 0.6)
        g.gone[k] = g.t
    }
}
