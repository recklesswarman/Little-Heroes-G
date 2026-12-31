@file:Suppress("LocalVariableName", "NAME_SHADOWING") // The names of the web's engine.

package com.littleheroes.feature.brushing.battle

import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

internal fun BattleEngine.step(dt: Double) {
    val s = state
    val g = this.g
    val b = g.boss
    g.t += dt
    g.shake = if (calm) 0.0 else max(0.0, g.shake - dt * 2.4)
    val V = s.view
    val on = V == "play" && s.run && !s.opt
    val pt = if (V in listOf("ready", "off", "win", "away") || s.opt) 1 else 0
    g.p = if (g.isPlaced) g.p + (pt - g.p) * min(1.0, dt * 6) else pt.toDouble()
    g.isPlaced = true
    talkStep()
    jig(dt)
    b.arm = maxOf(0.0, b.arm - dt * 1.3, b.wind)
    for (o in g.sp2) {
        o.a += dt
    }
    g.sp2.keep { o -> o.a < 0.42 }
    if (s.run || V != "play") {
        moves(dt)
    }
    b.flinch = max(0.0, b.flinch - dt * 4)
    val bx = BX + aside.x + BPX * g.p + sin(g.t * (if (g.sur.mood == 1) 0.4 else if (g.sur.mood == 2) 1.2 else 0.8)) * W * 0.06
    val by = BY + aside.y + BPY * g.p + sin(g.t * 1.7) * 12
    b.kx = b.kx * 0.82
    val LS = g.tp?.i == 4 && g.tp!!.t > 0.5
    if (g.frozen > 0) {
        b.fz = b.fz ?: Spot(b.x, b.y)
        b.x = b.fz!!.x
        b.y = b.fz!!.y
        b.rot = 0.0
    } else {
        b.fz = null
        b.x = bx + b.kx + b.ox + (if (LS) sin(g.t * 26) * 5 else 0.0)
        b.y = by + b.oy + (if (LS) g.tp!!.tug * 46 else 0.0)
    }
    b.hit = max(0.0, b.hit - dt * 5)
    for (t in g.teeth) {
        t.rec = max(0.0, t.rec - dt * 6)
        t.jump = max(0.0, t.jump - dt * 1.9)
        t.flash = max(0.0, t.flash - dt * 8)
        t.goo = max(0.0, t.goo - (if (on) dt else 0.0))
    }
    drift(dt)
    g.fx.keep { o -> o.a < o.l }
    g.words.keep { o -> o.a < 1 }
    g.conf.keep { o -> o.y < H + 40 }
    if (V == "song") {
        if (!g.sang) {
            g.sang = true
            say("rex", "song", 3)
        }
        val n = s.vid
        val S = g.sur
        if (n <= 10 && S.place != 0 && !g.s1) {
            g.s1 = true
            say("rex", "qp" + S.place, 3)
            word(PL[S.place]!!.n, W / 2, H * 0.3, 0xFFFFFFFF, 80.0)
        }
        if (n <= 6 && S.mood != 0 && !g.s2) {
            g.s2 = true
            say("rex", "qm" + S.mood, 3)
        }
        if (n <= 3 && n != g.tk) {
            g.tk = n
            fx(if (n != 0) "tick" else "go", 0.5, 0.0, 1.0)
        }
        return
    }
    if (V == "win") {
        party(dt)
        if (!g.wonSay && g.t - g.wonAt > 0.6) {
            g.wonSay = true
            say("rex", if (s.duo) "duowin" else "win", 3)
            g.q = if (g.sur.gold) Cue("rex", "qc", 2, g.t + 3) else Cue("rex", "rinse", 2, g.t + 3)
        }
        if (g.t - g.wh > 5 && b.m.isEmpty()) {
            g.wh = g.t
            act("hop", 1.0)
        }
        if (g.conf.size < 70 && random() < 0.5) {
            g.conf.add(Speck(x = random() * W, y = -20.0, vx = (random() - 0.5) * 80, vy = 120.0, g = 60.0, c = listOf(0xFFFFB961, 0xFF54E98A, 0xFF5FBAFF, 0xFFFF8AC0, 0xFFFFFFFF)[floorInt(random() * 5)], q = random() * 6, a = 0.0))
        }
        return
    }
    if (V == "away") {
        if (!g.gone1) {
            g.gone1 = true
            say("v", "away", 3)
            g.q = Cue("rex", "away", 2, g.t + 2)
        }
        g.leave = min(0.42, g.leave + dt * 0.16)
        return
    }
    if (g.end > 0) {
        endStep(dt)
        return
    }
    if (V == "ready" && !g.hi && g.t > 0.3) {
        g.hi = true
        act("hop", 1.0)
    }
    if (V == "song" || !on) {
        g.hp = null
    }
    if (!on) {
        return
    }
    g.sec = if (clock > 0) max(clock - 0.98, min(clock, g.sec - dt)) else 0.0
    val n = ceilInt(g.sec)
    if (s.phase == "floss") {
        if (!g.f1) {
            g.f1 = true
            say("rex", "floss", 3)
        }
        if (n <= s.total / 2.0 && !g.f2) {
            g.f2 = true
            say("rex", "floss2", 3)
        }
        g.auto -= dt
        if (g.auto <= 0) {
            g.auto = 1.5
            g.fl++
            flossPop(g.fl % 6)
        }
        return
    }
    val hp = max(0.01, g.sec / s.total)
    b.hp += (hp - b.hp) * min(1.0, dt * 3)
    if (!g.brushing) {
        g.stopT -= dt
        if (g.stopT <= 0) {
            g.brushing = true
            word("Blasters on!", W / 2, H * 0.3, 0xFF54E98A, 74.0)
            say("rex", "back", 3)
            fx("power", 0.5)
        }
    }
    g.up = max(0.0, g.up - dt)
    g.shield = if (g.up != 0.0) 0.0 else min(100.0, g.shield + dt * 4)
    if (g.brushing) {
        g.blast = min(100.0, g.blast + dt * 5)
    }
    enStep(dt)
    aimStep(dt)
    muckStep()
    fiveStep(dt)
    if (g.touched && !g.told2 && g.sec < s.total - 22 && g.sec > 20 && g.megas == 0) {
        g.told2 = true
        say("rex", "hold", 2)
    }
    g.auto -= dt
    if (g.auto <= 0) {
        g.auto = if (g.aim != null) 0.19 else if (g.sec < 10) 0.22 else 0.36
        if ((g.brushing || g.aim != null) && !(g.en != null && g.en!!.t < 5.4)) {
            volley()
        }
    }
    if (g.star > 0) {
        g.star -= dt
        if (g.starGot >= 8) {
            g.star = 0.0
            fx("starwin", 0.7)
            say("rex", "starwin", 3)
            stats.stars = stats.stars + 1
            onStarWin()
            word("+10 coins!", W / 2, H * 0.34, 0xFFFFD76A, 84.0)
            pop(W / 2, H * 0.34, listOf(0xFFFFD76A, 0xFFFFFFFF), 40, 500.0)
        } else if (g.star <= 0) {
            word("Good try!", W / 2, H * 0.34, 0xFFFFFFFF, 64.0)
            say("rex", "startry", 2)
        }
    }
    extra(dt)
    if (g.wave > 0) {
        if (g.wave < 0.02) {
            fx("blast", 0.9)
            say("rex", "blastgo", 3)
        }
        g.wave += dt
        if (g.wave > 0.55 && !g.waved) {
            g.waved = true
            g.shake = 1.0
            pop(b.x, b.y, listOf(0xFFFFFFFF, 0xFF7FD8FF, 0xFFBFEFFF, 0xFF54E98A), 90, 640.0)
            word("Bubble blast!", W / 2, H * 0.3, 0xFFFFFFFF, 92.0)
            g.shell = 0.0
            b.hit = 1.0
            b.kx = 40.0
            g.candy.clear()
            g.bugs.clear()
            for (i in 0 until 12) {
                g.stick.add(Foam(x = (random() - 0.5) * 0.5, y = (random() - 0.55) * 0.6, r = 20 + random() * 18, a = 0.0))
            }
            b.flinch = 1.0
            bfx(0.8, 0.0)
        }
        if (g.wave > 1.4) {
            g.wave = 0.0
            g.waved = false
        }
    }
    g.next -= dt
    b.wind = if (g.next < 0.7 && g.shell == 0.0 && g.sec > 9) 1 - max(0.0, g.next) / 0.7 else 0.0
    if (g.next <= 0 && g.sec > 9) {
        if (g.rush > 0) {
            g.rush--
            g.next = 1.1 * DF.gap
            g.evt++
            toss(max(1, g.rush % 2 + DF.toss - 1))
            if (g.rush == 4) {
                say("rex", "candy", 3)
            }
        } else {
            director()
        }
    }
    for (c in g.candy) {
        c.a += dt
        if (c.back) {
            c.x += c.vx * dt
            c.y += c.vy * dt
            if (hypot(c.x - b.x, c.y - b.y) < BS * 0.25) {
                c.dead = true
                hurt(c.x, c.y, true)
            }
            continue
        }
        val k = min(1.0, c.a / c.d)
        val p = tooth(c.to)
        c.x = c.sx + (p.x - c.sx) * k
        c.y = c.sy + (p.y - 30 - c.sy) * k - sin(k * 3.14) * 130
        c.k = k
        if (g.up != 0.0 && k > 0.74) {
            val a = atan2(b.y - c.y, b.x - c.x)
            c.back = true
            c.vx = cos(a) * 900
            c.vy = sin(a) * 900
            word("Bounce!", c.x, c.y - 40, 0xFFA3E6FF, 50.0)
        } else if (k >= 1) {
            c.dead = true
            g.teeth[c.to].goo = 2.2
            g.combo = 0
            g.shake = 0.5
            pop(c.x, c.y, listOf(0xFFFF8AC0, 0xFFFFB961, 0xFFC56BFF), 18)
            word("Splat!", p.x, p.y - 110, 0xFFFF9CCF, 54.0)
            fx("splat", 0.6)
        }
    }
    for (q in g.bugs) {
        q.hit = max(0.0, q.hit - dt * 5)
        q.p += dt
        val p = tooth(q.to)
        val dx = p.x - q.x
        val dy = p.y - 90 - q.y
        val L = hypot(dx, dy).let { if (it == 0.0) 1.0 else it }
        q.d = if (dx > 0) 1 else -1
        if (L > 26) {
            q.x += dx / L * 78 * dt + sin(q.p * 5) * 0.9
            q.y += dy / L * 78 * dt + cos(q.p * 6) * 1.6
        } else {
            q.bite = q.bite + dt
            if (q.bite > 2) {
                q.hp = 0
                g.teeth[q.to].goo = 1.4
                g.combo = 0
            }
        }
    }
    val SP = if (g.star > 0) starAt() else null
    for (o in g.shots) {
        o.a += dt
        o.x += o.vx * dt
        o.y += o.vy * dt
        if (o.mega) {
            megaHit(o)
            continue
        }
        if (SP != null && hypot(SP.x - o.x, SP.y - o.y) < 62) {
            o.dead = true
            g.starGot++
            g.starHit = 1.0
            fx("star", 0.5)
            pop(o.x, o.y, listOf(0xFFFFD76A, 0xFFFFFFFF), 12)
            word(min(8, g.starGot).toString() + " of 8", SP.x, SP.y - 66, 0xFFFFD76A, 44.0)
            continue
        }
        for (c in g.candy) {
            if (!c.dead && !c.back && hypot(c.x - o.x, c.y - o.y) < 58) {
                o.dead = true
                burst(c)
                break
            }
        }
        if (!o.dead) {
            for (q in g.bugs) {
                if (q.hp > 0 && hypot(q.x - o.x, q.y - o.y) < 44) {
                    o.dead = true
                    q.hp--
                    q.hit = 1.0
                    pop(o.x, o.y, listOf(0xFFFFFFFF), 5)
                    if (q.hp <= 0) {
                        squash(q)
                    }
                    break
                }
            }
        }
        if (!o.dead && g.shell > 0 && hypot(o.x - b.x, o.y - b.y) < BS * 0.47) {
            o.dead = true
            g.shell = max(0.0, g.shell - (if (g.aim != null) 0.45 else if (o.big) 0.3 else 0.1) * power)
            g.shellHit = 1.0
            fx("jelly", 0.4, 0.1)
            pop(o.x, o.y, listOf(0xFF8FF0B0, 0xFFFFFFFF), 6)
            if (g.shell == 0.0) {
                word("Wall smashed!", W / 2, H * 0.3, 0xFF8FF0B0, 78.0)
                pop(b.x, b.y, listOf(0xFF8FF0B0, 0xFFC9FFDC, 0xFF3FC774), 60, 560.0)
                g.shake = 0.7
                fx("smash", 0.8)
                say("rex", "wallwin", 3)
                stun()
            }
        }
        if (!o.dead && g.shell == 0.0 && !(g.sp?.k == 6) && !(g.peek != null && g.peek!!.up < 0.5) && hypot((o.x - b.x) / 1, o.y - b.y - BS * 0.04) < BS * 0.24) {
            o.dead = true
            hurt(o.x, o.y, o.big)
        }
        if (o.x < -40 || o.x > W + 40 || o.y < -40 || o.y > H + 40) {
            o.dead = true
        }
    }
    g.shellHit = max(0.0, g.shellHit - dt * 5)
    g.shots.keep { o -> !o.dead }
    g.candy.keep { o -> !o.dead }
    g.bugs.keep { o -> o.hp > 0 }
    if (g.sec <= 0) {
        g.end = 0.01
        b.hp = 0.0
        g.shake = 1.0
        g.shots.clear()
        g.candy.clear()
        g.bugs.clear()
        g.shell = 0.0
        g.hp = null
        g.tp = null
        g.pw = null
        g.pu = null
        g.peek = null
        g.sp = null
        g.frozen = 0.0
        g.dizzy = 0.0
        b.m = ""
    }
}

internal fun BattleEngine.extra(dt: Double) {
    val g = this.g
    val b = g.boss
    val s = state
    spStep(dt)
    powStep(dt)
    helpStep(dt)
    if (g.dizzy > 0) {
        g.dizzy = max(0.0, g.dizzy - dt)
        g.dz -= dt
        if (g.dz <= 0) {
            g.dz = 0.5
            if (g.aim == null) {
                bonk(b.x + (random() - 0.5) * 120, b.y, true)
            }
        }
        if (g.dizzy <= 0) {
            g.next = max(g.next, 2.4)
            if (g.taps > 5) {
                word(g.taps.toString() + " taps! Wow!", W / 2, H * 0.3, 0xFF54E98A, 80.0)
            }
        }
    }
    if (g.pu != null) {
        val P = g.pu!!
        P.a += dt
        P.x += W * 0.11 * dt
        P.y = H * (if (W > H) 0.47 else 0.42) + sin(P.a * 2.2) * 60
        if (P.x > W * 0.72) {
            getPower()
        }
    }
    if (g.pw != null) {
        g.pw!!.t -= dt
        if (g.pw?.k == 2 && g.brushing) {
            g.pw!!.d = g.pw!!.d - dt
            val to = g.aim ?: Spot(x = b.x, y = b.y)
            g.pw!!.x = to.x
            g.pw!!.y = to.y
            if (g.pw!!.d <= 0) {
                g.pw!!.d = 0.13
                fx("beam", 0.16, 0.2)
                for (c in g.candy) {
                    if (hypot(c.x - to.x, c.y - to.y) < 80) {
                        burst(c)
                    }
                }
                if (g.shell == 0.0 && g.peek == null && !(g.sp?.k == 6)) {
                    hurt(to.x + (random() - 0.5) * 70, to.y + (random() - 0.5) * 70)
                } else if (g.shell != 0.0) {
                    g.shell = max(0.01, g.shell - 0.4)
                }
            }
        }
        if (g.pw!!.t <= 0) {
            g.pw = null
        }
    }
    val st = if (b.hp <= 0.33) 2 else if (b.hp <= 0.66) 1 else 0
    if (st > g.rage ?: st && g.sp == null && g.peek == null) {
        act("roar", 1.3)
        g.mad = 1.3
        g.shake = 0.8
        fx("v" + voiceOf(s.boss) + "r", 0.8)
        say("v", "rage", 3)
        g.q = Cue("rex", "rage", 2, g.t)
        g.next = max(g.next, 3.0)
    }
    if (st > g.rage ?: st) {
        g.rageAt = g.t
    }
    g.rage = max(st, g.rage ?: st)
    g.mad = max(0.0, g.mad - dt)
    val z = zone()
    if (zq && g.sec < s.total - 9) {
        zq = false
        say("rex", "z4", 3)
    }
    if (g.z != null && g.z != z) {
        say("rex", "z" + z, 3)
    }
    g.z = z
    if (g.blast >= 100 && !g.bl) {
        g.bl = true
        say("rex", "blast", 2)
    }
    if (g.blast < 100) {
        g.bl = false
    }
    if (g.talk == null && g.t - g.lastTalk > 5.2) {
        g.chat = g.chat + 1
        if (g.chat % 3 == 2) {
            say("v", "taunt", 1)
            if (b.m.isEmpty() && g.sp == null && g.peek == null && g.dizzy == 0.0 && g.frozen == 0.0 && g.tp == null && g.sur.mood != 1) {
                act("hop", 0.9)
            }
        } else {
            say("rex", if (g.combo > 40 && g.chat % 3 == 0) "streak" else if (g.chat % 2 != 0) "idle" else "hit", 1)
        }
    }
}

internal fun BattleEngine.endStep(dt: Double) {
    val g = this.g
    val b = g.boss
    val s = state
    val o = g.end
    g.end += dt
    fun at(t: Double) = o < t && g.end >= t
    if (at(0.03)) {
        say("rex", "brush", 3)
        word("Giant toothbrush!", W / 2, H * 0.3, 0xFFFFFFFF, 84.0)
        fx("whoosh", 0.7)
    }
    if (g.end > 0.7 && g.end < 3.2) {
        fx("scrub", 0.5, 0.8, 1.0)
        if (random() < 0.6) {
            g.stick.add(Foam(x = (random() - 0.5) * 0.6, y = (random() - 0.5) * 0.75, r = 22 + random() * 26, a = 0.0))
        }
        if (g.stick.size > 46) {
            g.stick.removeAt(0)
        }
        b.hit = 0.4
        b.kx = sin(g.t * 16) * 12
        if (random() < 0.3) {
            pop(b.x + (random() - 0.5) * 260, b.y + (random() - 0.5) * 260, listOf(0xFFFFFFFF, 0xFFBFEFFF), 5)
        }
        if (at(1.6)) {
            say("v", "hurt", 3)
        }
    }
    if (at(3.3)) {
        g.stick.clear()
        g.shake = 1.0
        fx("blast", 0.7)
        b.arm = 1.0
        act("spin", 0.9)
        word(villainName(s.boss) + " is clean!", W / 2, H * 0.3, 0xFFFFFFFF, 80.0)
        pop(b.x, b.y, listOf(0xFFFFFFFF, 0xFF7FD8FF, 0xFFFFD76A, 0xFF54E98A), 150, 780.0)
        for (t in g.teeth) {
            t.jump = 1.0
        }
    }
    if (at(3.9)) {
        say("v", "thanks", 3)
    }
    if (g.end > 5.2) {
        party(dt)
    }
    if (at(5.2)) {
        fx("party", 0.75, 0.0, 1.0)
        fx("claps", 0.5, 0.0, 1.0)
    }
    if (at(9.1)) {
        fx("claps", 0.5, 0.0, 1.0)
    }
    if (at(6.6)) {
        say("rex", "party", 2)
        g.shake = 0.3
    }
    if (g.end > 5.2) {
        for (t in g.teeth) {
            if (t.jump <= 0) {
                t.jump = 0.9
            }
        }
    }
    if (g.end > 11) {
        g.end = 0.0
        state.view = "win"
        onPartyOver()
        fx("win", 0.7, 0.0, 1.0)
        g.lastTalk = g.t
        g.wonAt = g.t
    }
}

internal fun BattleEngine.party(dt: Double) {
    val g = this.g
    val s = state
    val win = s.view == "win"
    val soft = g.sur.night
    g.fw = g.fw - dt
    if (g.fw <= 0) {
        g.fw = if (win) 1.1 else 0.42
        val x = W * (0.1 + random() * 0.8)
        val y = H * (0.12 + random() * (if (W > H) 0.3 else 0.25))
        val C = listOf(listOf(0xFFFFD76A, 0xFFFFFFFF), listOf(0xFFFF8AC0, 0xFFFFD0E6), listOf(0xFF7FE3FF, 0xFFFFFFFF), listOf(0xFF8FF0B0, 0xFFFFFFFF), listOf(0xFFC98BFF, 0xFFFFD76A))[floorInt(random() * 5)]
        for (i in 0 until 26) {
            val a = i * 0.2417
            val v = if (i % 2 != 0) 330 else 210
            g.fx.add(Speck(x = x, y = y, vx = cos(a) * v, vy = sin(a) * v, g = 130.0, r = 10.0, c = C[i % 2], a = 0.0, l = 1.0))
        }
        if (g.fx.size > 260) {
            g.fx.dropFirst(g.fx.size - 260)
        }
        if (!soft) {
            fx("boomer", if (win) 0.18 else 0.35, 1.2)
        }
    }
    if (!win && random() < 0.9) {
        for (d in listOf(0, 1)) {
            g.conf.add(Speck(x = if (d != 0) W + 10 else -10.0, y = H * 0.6, vx = (if (d != 0) -1 else 1) * (260 + random() * 420), vy = -520 - random() * 380, g = 620.0, c = listOf(0xFFFFB961, 0xFF54E98A, 0xFF5FBAFF, 0xFFFF8AC0, 0xFFFFFFFF)[floorInt(random() * 5)], q = random() * 6, a = 0.0))
        }
    }
    if (g.conf.size > 130) {
        g.conf.dropFirst(g.conf.size - 130)
    }
}

internal fun BattleEngine.enter() {
    val g = this.g
    g.en = Entrance(t = 0.0, k = EN[state.boss])
    g.boss.m = ""
    say("rex", "warn", 3)
    enOff()
}

internal fun BattleEngine.enOff() {
    val g = this.g
    val E = g.en ?: return
    val t = E.t
    val u = max(0.0, min(1.0, (t - 1.7) / 1))
    val bk = 1 - (1 - u).pow(3)
    val L = t - 2.7
    val wb = if (L > 0) -0.3 * exp(-L * 4) * cos(L * 15) else 0.0
    var x = 0.0
    var y = 0.0
    var r = 0.0
    if (E.k == 0) {
        y = -(1 - u * u) * (BY + BS * 0.7)
    }
    if (E.k == 1) {
        y = (1 - bk) * (H * 0.75) - sin(u * 3.1416) * 70
    }
    if (E.k == 2) {
        x = (1 - bk) * W * 0.95
        r = (1 - bk) * 9
    }
    if (E.k == 3) {
        x = -(1 - bk) * W * 0.9
        y = -sin(u * 3.1416) * H * 0.3
        r = (1 - bk) * -0.6
    }
    if (E.k == 4) {
        val st = min(3, floorInt(u * 3))
        val f = if (u >= 1) 1.0 else (st + ease(u * 3 - st)) / 3
        x = -(1 - f) * W * 0.85
        y = if (u < 1) -sin(u * 3 % 1 * 3.1416) * 110 else 0.0
    }
    if (E.k == 5) {
        x = if (u < 0.8) W * (0.75 - u * 0.25) else W * 0.55 * (1 - ease((u - 0.8) * 5))
    }
    E.o = Shift(x = x, y = y, r = r, s = wb)
}

internal fun BattleEngine.enStep(dt: Double) {
    val g = this.g
    val E = g.en
    val s = state
    val b = g.boss
    val B = s.boss
    if (E == null) {
        return
    }
    val o = E.t
    E.t += dt
    fun at(q: Double) = o < q && E.t >= q
    enOff()
    for (q in doubleArrayOf(0.1, 0.65, 1.2)) {
        if (at(q)) {
            fx("step", 0.8)
            g.shake = 0.45
            for (t in g.teeth) {
                t.jump = max(t.jump, 0.4)
            }
        }
    }
    if (at(1.65)) {
        fx(listOf("whoosh", "splashup", "roll", "flap", "step", "v10a")[E.k], 0.7)
    }
    if (E.k == 4) {
        for (q in doubleArrayOf(2.03, 2.36)) {
            if (at(q)) {
                fx("step", 0.8)
                g.shake = 0.6
            }
        }
    }
    if (at(2.68)) {
        g.shake = 1.0
        b.arm = 1.0
        fx("slam", 0.9)
        fx("v" + voiceOf(B) + "r", 0.7)
        pop(b.x, GY - 60, if (E.k == 1) listOf(0xFF7FD8FF, 0xFFFFFFFF, 0xFFBFEFFF) else listOf(0xFFC4476B, 0xFFFFA9BD, 0xFFFFFFFF), 60, 620.0)
        for (t in g.teeth) {
            t.jump = 1.0
        }
        say("v", "intro", 3)
        g.q = Cue("rex", if (g.sur.gold) "qg" else if (s.duo) "duo" else "fight", 2, g.t + 2.5)
    }
    if (E.t > 5.6) {
        g.en = null
    }
}

internal fun BattleEngine.muckStep() {
    val g = this.g
    val b = g.boss
    if (state.phase == "floss" || blobs().size == 0) {
        return
    }
    val G = g.gone2
    val now = cleanSpots()
    if (G != null) {
        for (o in now) {
            if (!(o in G)) {
                val x = b.x + (o.x / 600 - 0.5) * BS
                val y = b.y + (o.y / 600 - 0.5) * BS
                if (g.peek == null) {
                    pop(x, y, listOf(0xFFFFFFFF, 0xFFFFE98A, 0xFFB9B23C), 14, 300.0)
                }
                fx("squeak", 0.4, 0.8)
                if (o.k == o.n - 1 && hasClean(o.z) && g.sec > 5) {
                    word("Shiny!", x, y, 0xFFFFFFFF, 58.0)
                    splat(x, y, 110.0, 0xFFFFF3A0)
                    g.cl = Cleaned(z = o.z, t = 0.5)
                }
            }
        }
    }
    g.gone2 = now
    if (g.cl != null) {
        g.cl!!.t -= 0.05
        if (g.cl!!.t <= 0) {
            say("rex", "clean" + g.cl!!.z, 2)
            g.cl = null
        }
    }
}

internal fun BattleEngine.zp(z: Int): Double {
    val s = state
    val g = this.g
    if (s.view == "win" || g.end > 0) {
        return 1.0
    }
    if (s.view != "play" || s.phase == "floss") {
        return 0.0
    }
    val (a, b) = listOf(doubleArrayOf(90.0, 60.0), doubleArrayOf(30.0, 10.0), doubleArrayOf(10.0, 1.5), doubleArrayOf(60.0, 30.0), doubleArrayOf(116.0, 90.0))[z]
    return max(0.0, min(1.0, (a - g.sec) / (a - b)))
}

internal fun BattleEngine.zone(): Int {
    val r = this.g.sec / state.total
    return if (r > 0.75) 4 else if (r > 0.5) 0 else if (r > 0.25) 3 else if (r > 0.083) 1 else 2
}

internal fun BattleEngine.tooth(i: Int): Stand {
    val a = (i - 2) / 2.0
    val p = this.g.p
    return Stand(x = W * 0.5 + PX * p + a * TX * (1 - PT * p), y = TY + PY * p + a * a * -26 + (if (i == 2) 10 else 0), s = (if (i == 2) 1.22 else 1.0) * TS * (1 - PT * p))
}

internal fun BattleEngine.starAt(): Spot {
    val t = this.g.t
    return Spot(x = W * 0.5 + sin(t * 1.1) * W * 0.33, y = BY + 40 + sin(t * 2.3) * 80)
}

/** The villain stands where it will fight and taunts the teeth warriors. Its words show as a bubble too. */
internal fun BattleEngine.taunt() {
    state.view = "taunt"
    say("v", "taunt", 3)
}

/** @param entrance False when the villain is on stage already. */
internal fun BattleEngine.begin(total: Int, entrance: Boolean = true) {
    val g = this.g
    g.sec = total.toDouble()
    clock = total.toDouble()
    g.boss.hp = 1.0
    g.auto = 0.4
    g.next = 8.5
    g.A.clear()
    g.gone2 = null
    g.lastHF = g.t + 6
    g.shots.clear()
    g.stick.clear()
    g.rage = 0
    g.z = null
    g.brushing = true
    stats = BattleStats(started = g.t)
    state.view = "play"
    state.phase = "brush"
    state.sec = total
    state.total = total
    state.run = true
    if (entrance) enter() else say("rex", "warn", 3)
    zq = true
}

internal fun BattleEngine.startFloss(total: Int) {
    this.g.sec = total.toDouble()
    clock = total.toDouble()
    state.view = "play"
    state.phase = "floss"
    state.sec = total
    state.total = total
    state.run = true
}

internal fun BattleEngine.setClock(sec: Int) {
    clock = max(0.0, sec.toDouble())
    state.sec = sec
}

internal fun BattleEngine.setBoss(i: Int, silent: Boolean = false) {
    if (i !in BOSS.indices || i == state.boss) {
        return
    }
    this.g.stick.clear()
    state.boss = i
    if (silent) {
        return
    }
    sound.prepare("v" + voiceOf(i))
    act("hop", 0.8)
    say("rex", "n" + i, 3)
}

internal fun BattleEngine.setBrushing(on: Boolean) {
    val g = this.g
    if (on) {
        if (!g.brushing) {
            g.stopT = 0.0
        }
        return
    }
    if (!g.brushing || g.en != null || g.end != 0.0 || state.view != "play") {
        return
    }
    g.brushing = false
    g.stopT = 9.0
    say("rex", "stop", 3)
}

internal fun BattleEngine.caption(): String {
    return if (this.g.cap != null && this.g.t < this.g.cap!!.end) this.g.cap!!.text else ""
}
