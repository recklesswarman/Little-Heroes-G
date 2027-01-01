@file:Suppress("PropertyName") // The names of the web's engine.

package com.littleheroes.feature.brushing.battle

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * The brushing battle itself: five tooth warriors against one villain. The page owns the clock, the
 * rewards and the buttons and drives this engine; the engine owns the picture, the voices and the
 * sounds.
 *
 * It is the web's `src/battle/battleEngine.js`, line by line, spread over the files beside this one,
 * and `BattleParityTest` plays both to compare every stroke. So change the web first, then change the
 * same lines here. Short names used throughout: `g` is the running battle, `s` what the page sees,
 * `b` the villain, `c` the pen, and `W` and `H` the size of the stage in its own units.
 */
internal class BattleEngine(
    val art: Art,
    val sound: BattleSound,
    val calm: Boolean = false,
    val onStarWin: () -> Unit = {},
    val onPartyOver: () -> Unit = {},
    var state: BattleState = BattleState(),
    level: String = "medium",
    private var golden: Boolean = false,
    /** Calm and dark, or else as the hour says. */
    private var night: Boolean? = null,
    shieldBonus: Double = 0.0,
    private val hour: () -> Int = { java.time.LocalTime.now().hour },
    private val chance: () -> Double = Math::random,
) {
    var stats = BattleStats()
    var DF = BattleData.levels.getValue(level)
        private set
    var shieldBonus = shieldBonus
        private set

    /** How hard the kid's weapon hits: 1.2 is 20 percent harder. The battle still lasts as long as the brushing. */
    var power = 1.0
        private set

    /** A villain a parent made keeps its own name on one of the drawn villains. */
    private var renamed: Pair<Int, String>? = null

    private var stage = Stage.of(1280.0, 800.0)
    val W get() = stage.W
    val H get() = stage.H
    val TX get() = stage.TX
    val TY get() = stage.TY
    val TS get() = stage.TS
    val GY get() = stage.GY
    val BX get() = stage.BX
    val BY get() = stage.BY
    val BS get() = stage.BS
    val PX get() = stage.PX
    val PY get() = stage.PY
    val PT get() = stage.PT
    val BPX get() = stage.BPX
    val BPY get() = stage.BPY
    val PB get() = stage.PB

    var g = newGame()
        private set

    /** How high the villain's words are during the battle, where the web's place is taken. */
    var bubbleTop: Double? = null
    /** Where the villain's words have to end, when the small song video is beside them. */
    var bubbleRight: Double? = null

    /** How far in from each side the page's round buttons reach at the bottom. */
    var buttonsEdge = 0.0

    /** Where the villain's words and the two names were last drawn. */
    var bubbleAt: Stage.Area? = null
    val namesAt = arrayOfNulls<Stage.Area>(2)

    /** How far the villain steps out of the small song video's way. */
    var aside = Spot(0.0, 0.0)

    /** Seconds left, as the page says. */
    var clock = state.sec.toDouble()

    /** Ask for the tongue once the first corner is under way. */
    var zq = false

    /** How far the villain's mouth is open. */
    var mo = 0.0
    private var was = -1
    private val timers = mutableListOf<Timer>()
    private var time = 0.0
    val talking = Talking()

    // The scenery, and the villain in three steps, are drawn on sheets of their own. The scenery stays, the villain moves.
    var sk = ""
        private set
    val sv = art.layer()
    val c1 = art.movingLayer()
    val c2 = art.movingLayer()
    val c3 = art.movingLayer()

    private var spots: List<Blob> = emptyList()
    private var spotted = -1
    private var spotsOn: Picture? = null

    init {
        roll()
    }

    private fun newGame() = Game(state.sec.toDouble(), Foe(if (state.phase == "brush") state.sec.toDouble() / state.total else 1.0))

    /** Settle what depends on who is brushing, just before the song or the battle starts. */
    fun prepare(level: String, golden: Boolean, shieldBonus: Double, night: Boolean? = null, hitBonus: Int = 0) {
        BattleData.levels[level]?.let { DF = it }
        this.golden = golden
        this.shieldBonus = shieldBonus
        power = 1 + hitBonus / 100.0
        this.night = night
        roll()
    }

    fun nameVillain(i: Int, name: String?) {
        renamed = name?.let { i to it }
    }

    /** A parent's four pictures, drawn for the villain they stand in for. Until they are read, that one shows. */
    private var own: Pair<Int, Picture>? = null

    fun ownLooks(i: Int, looks: List<String>) {
        own = if (looks.size == 4) i to art.sheet(looks) else null
        spotted = -1
    }

    fun ownSheet(i: Int) = own?.takeIf { it.first == i }?.second?.takeIf { it.ok }

    /** The villain's four pictures, two by two. */
    fun sheet(i: Int) = ownSheet(i) ?: pic(BattleData.villains[i].pic)

    /** The kid's weapon, held by the middle warrior. */
    var weapon: Picture? = null
        private set

    fun arm(url: String?) {
        weapon = url?.let(art::web)
    }

    fun isRenamed(i: Int) = renamed?.first == i

    /** A parent's villain has no tentacles or shell to talk about, so it sounds like the first one, plain lines only. */
    fun voiceOf(i: Int) = if (isRenamed(i)) 0 else i

    fun villainName(i: Int) = renamed?.takeIf { it.first == i }?.second ?: BattleData.villains[i].name

    fun reset() {
        g = newGame()
        clock = state.sec.toDouble()
        roll()
    }

    /** Time goes on by [dt] seconds. */
    fun tick(dt: Double) {
        time += dt
        val due = timers.filter { it.at <= time }
        timers.removeAll(due)
        due.forEach { it.act() }
        var k = dt
        while (k > 0) {
            step(min(0.05, k))
            k -= 0.05
        }
    }

    /** The stage for a screen this large, in any unit. */
    fun fit(width: Double, height: Double) {
        if (width > 0 && height > 0) stage = Stage.of(width, height)
    }

    fun later(seconds: Double, act: () -> Unit) {
        timers += Timer(time + seconds, act)
    }

    private class Timer(val at: Double, val act: () -> Unit)

    fun random() = chance()

    fun bug(i: Int): Bug {
        val isLeft = i % 2 == 0
        return Bug(
            x = if (isLeft) -30.0 - i * 50 else W + 30 + i * 50, y = TY - 270 + (i % 3) * 62, to = if (isLeft) i % 2 else 4 - i % 2,
            d = if (isLeft) 1 else -1, k = i % 4, hp = DF.bug, p = i * 0.7, hit = 0.0,
        )
    }

    /** What is special about this battle. */
    private fun roll() {
        val hour = hour()
        val night = night ?: (hour >= 18 || hour < 5)
        var place = floorInt(random() * 6)
        if (place == was) place = (place + 1) % 6
        was = place
        g.sur = Surprise(
            place = place,
            night = night,
            mood = if (random() < (if (night) 0.5 else 0.15)) 1 else if (random() < 0.25) 0 else 2 + floorInt(random() * 3),
            gold = golden,
            help = if (random() < 0.5) 3 else floorInt(random() * 3),
            pal = BEAT.filter { it != state.boss }.let { it[floorInt(random() * it.size)] },
            at = 40 + random() * 42,
            off = floorInt(random() * 19),
            step = intArrayOf(1, 2, 4, 5, 7, 8)[floorInt(random() * 6)],
        )
    }

    fun pic(file: String) = art.picture(file)

    /** Draws the scenery once for each [key] and keeps it. */
    fun sceneLayer(key: String, k: Int, col: List<Long>) {
        if (sk == key) return
        sk = key
        sv.clear(W + 40, H + 40)
        sv.pen.translate(20.0, 20.0)
        paint(sv.pen, k, g.sur.night, col, GY + PY * (if (g.p > 0.5) 1 else 0))
    }

    private val stills = mutableMapOf<String, Layer>()

    /** A picture that is the same every time. It is painted once, twice as sharp as the stage, and kept. */
    fun still(c: Pen, key: String, x: Double, y: Double, w: Double, h: Double, by: Double = 1.0, paint: (Pen) -> Unit) {
        val sheet = stills.getOrPut(key) {
            art.layer().also {
                it.clear(w * 2, h * 2)
                it.pen.scale(2.0, 2.0)
                it.pen.translate(-x, -y)
                it.pen.lineJoin = "round"
                it.pen.lineCap = "round"
                paint(it.pen)
            }
        }
        c.drawImage(sheet, x * by, y * by, w * by, h * by)
    }

    fun nearestTooth(x: Double) = (0..4).minBy { abs(tooth(it).x - x) }

    /** What a toothbrush rocket flies to. */
    fun rocketGoal(): Placed = g.sp?.I?.find { !it.dead && it.a > 0 } ?: g.candy.find { !it.dead && !it.back } ?: g.boss

    fun drift(dt: Double) {
        for (o in g.words) o.a += dt
        for (specks in listOf(g.fx, g.conf)) {
            for (o in specks) {
                o.a += dt
                o.x += o.vx * dt
                o.y += o.vy * dt
                o.vy += o.g * dt
            }
        }
    }

    /** Where dirt sits on this villain: on its body, never on its eyes or mouth. */
    fun blobs(): List<Blob> {
        val mine = ownSheet(state.boss)
        if (spotted == state.boss && spotsOn === mine) return spots
        val picture = sheet(state.boss)
        if (!picture.ok) return emptyList()
        spotted = state.boss
        spotsOn = mine
        spots = findBlobs(state.boss, picture.solid)
        return spots
    }

    fun cleanSpots() = blobs().filter { zp(it.z) >= (it.k + 1).toDouble() / it.n }

    fun hasClean(z: Int) = "clean$z" in BattleData.lines.getValue("x")

    /** Where a finger is, in stage units, while it presses. */
    fun down(id: Long, p: Spot) {
        if (state.view != "play") {
            poke(p)
            return
        }
        if (state.phase == "floss") {
            flossPop((0..5).minBy { abs(flossX(it) - p.x) })
            return
        }
        g.A.keep { it.id != id }
        g.A.add(Aim(id, p.x, p.y, if (p.x > W / 2) 1 else 0))
        g.aim = p
        if (g.end > 0) {
            fx("wipe", 0.5)
            pop(p.x, p.y, listOf(WHITE, 0xFFBFEFFF), 14)
            return
        }
        if (tapAt(p) || poke(p)) return
        sweep(p)
        volley()
    }

    fun move(id: Long, p: Spot) {
        if (g.aim == null) return
        val a = g.A.find { it.id == id } ?: return
        a.x = p.x
        a.y = p.y
        sweep(p)
        val sp = g.sp
        if (sp != null && sp.k != 6 && g.t - g.drag > 0.09) {
            g.drag = g.t
            sp.I.find { !it.dead && it.a >= 0 && hypot(p.x - it.x, p.y - it.y) < it.r }?.let { spHit(it) }
        }
        if (g.end > 0 && random() < 0.4) pop(p.x, p.y, listOf(WHITE, 0xFFBFEFFF), 4)
    }

    fun lift(id: Long) {
        g.A.keep { it.id != id }
        if (g.A.isEmpty()) g.aim = null
    }

    fun close() {
        timers.clear()
        stopVoice()
    }
}

internal fun BattleEngine.flossX(k: Int) = W / 2 + (k - 2.5) * TX / 2

// The web's names for what it reads.
internal val BOSS get() = BattleData.villains
internal val PL get() = BattleData.places
internal val FC get() = BattleData.faces
internal val CANDY get() = BattleData.candy
internal val HELP get() = BattleData.helpers
internal val HN get() = BattleData.helperNames
internal val TN get() = BattleData.warriors
internal val TP get() = BattleData.powers
internal val TC get() = BattleData.warriorColors
internal val DC get() = BattleData.heroColors
internal val BEAT get() = BattleData.friends
internal val EN get() = BattleData.entrances

internal fun ease(at: Double): Double {
    val u = max(0.0, min(1.0, at))
    return u * u * (3 - 2 * u)
}

internal fun sq(x: Double) = x * x
internal fun floorInt(x: Double) = kotlin.math.floor(x).toInt()
internal fun floorInt(x: Int) = x
internal fun ceilInt(x: Double) = kotlin.math.ceil(x).toInt()
internal fun hypot(x: Double, y: Double) = kotlin.math.sqrt(x * x + y * y)

internal inline fun <T> MutableList<T>.keep(crossinline test: (T) -> Boolean) {
    removeAll { !test(it) }
}

internal fun <T> MutableList<T>.dropFirst(count: Int) = subList(0, count).clear()
