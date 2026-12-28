package com.littleheroes.feature.brushing.battle

/** Anything with a place on the stage. */
internal interface Placed {
    val x: Double
    val y: Double
}

internal class Spot(override val x: Double, override val y: Double) : Placed

/** Where a tooth warrior stands, and how large it is. */
internal class Stand(override val x: Double, override val y: Double, val s: Double) : Placed

/** What the page around the battle knows and sets. */
internal class BattleState(
    /** ready, song, play, win or away. */
    var view: String = "ready",
    var boss: Int = 0,
    /** brush or floss. */
    var phase: String = "brush",
    /** The options are open. */
    var opt: Boolean = false,
    /** 0 off, 1 soft, 2 loud. */
    var loud: Int = 2,
    var voice: Int = 2,
    var beat: Boolean = true,
    /** The brushing song plays. */
    var song: Boolean = false,
    /** Two kids brush. */
    var duo: Boolean = false,
    var hero: String = "Hero",
    var mate: String = "Friend",
    var run: Boolean = true,
    var sec: Int = 120,
    var total: Int = 120,
    /** Seconds until the battle starts. */
    var vid: Int = 15,
)

/** What the villain and its battle leave behind for the badges. */
internal class BattleStats(val started: Double = 0.0, var stars: Int = 0, var armor: Boolean = false, var burst: Boolean = false)

/** One battle as it runs. The names are the web engine's, so a change there is easy to bring here. */
internal class Game(var sec: Double, val boss: Foe) {
    var t = 0.0
    val shots = mutableListOf<Shot>()
    val fx = mutableListOf<Speck>()
    val candy = mutableListOf<Candy>()
    val bugs = mutableListOf<Bug>()
    val words = mutableListOf<Word>()

    /** Foam that sticks to the villain. */
    val stick = mutableListOf<Foam>()
    val conf = mutableListOf<Speck>()
    val teeth = listOf(30.0, 10.0, 50.0, 20.0, 40.0).mapIndexed { i, pow -> Tooth(i, pow) }

    /** What is special about this battle. */
    var sur = Surprise()

    /** The warrior power that runs, and the tooth whose power is next. */
    var tp: WarriorPower? = null
    var tq = -1
    var used = 0

    var frozen = 0.0
    var dizzy = 0.0
    var dz = 0.0
    var taps = 0
    var mad = 0.0
    var rage: Int? = null
    var rageAt = 0.0

    /** Fingers on the screen, and where the warriors aim. */
    val A = mutableListOf<Aim>()
    var aim: Placed? = null
    var drag = 0.0
    var megas = 0

    var auto = 0.0
    var vol = 0
    var next = 1.2
    var evt = 0
    var lk: String? = null
    var rush = 0

    /** The slime wall. */
    var shell = 0.0
    val shellMax = 10.0
    var shellHit = 0.0

    var blast = 20.0
    var bl = false
    var wave = 0.0
    var waved = false
    var shield = 40.0
    var up = 0.0
    var combo = 0

    var star = 0.0
    var starGot = 0
    var starHit = 0.0

    var shake = 0.0
    var brushing = true
    var stopT = 0.0
    var touched = true

    /** Seconds since the villain was beaten. */
    var end = 0.0
    var fw = 0.0
    var wonAt = 0.0
    var wonSay = false
    var wh = 0.0
    var leave = 0.0

    var sp: Special? = null
    var sp2 = mutableListOf<Foam>()
    var peek: Peek? = null

    /** A power that flies by, how many there were, and the one that is on. */
    var pu: PowerUp? = null
    var pn = -1
    var pw: Boost? = null

    /** The helper or friend who has come. */
    var hp: Helper? = null
    var hf: HighFive? = null
    var lastHF = 0.0
    var en: Entrance? = null

    /** Clean spots so far, and the one to cheer about. */
    var gone2: List<Blob>? = null
    var cl: Cleaned? = null

    /** 1 while the page shows a panel, and the stage makes room. */
    var p = 0.0
    var isPlaced = false
    var z: Int? = null
    var bk = -1.0

    // Flossing
    var fk = 0
    var ft = 0.0
    var fl = 0
    val gone = DoubleArray(6) { -9.0 }

    // Talking
    var talk: Talk? = null
    var q: Cue? = null
    var cap: Bubble? = null
    var bub: Bubble? = null
    var lastTalk = 0.0
    var lastB = -9.0
    var ouch = 0.0
    var chat = 0
    var met: Met? = null

    // Said once
    var told = false
    var told2 = false
    var hi = false
    var sang = false
    var s1 = false
    var s2 = false
    var f1 = false
    var f2 = false
    var gone1 = false
    var tk = -1
}

/** The villain. */
internal class Foe(var hp: Double) : Placed {
    override var x = 0.0
    override var y = 0.0
    var hit = 0.0
    var wind = 0.0

    /** Its move: enter, dodge, lunge, roar, spin or hop, for how long, and since when. */
    var m = ""
    var md = 0.0
    var mt = 0.0
    var land = false
    var dir = 1
    var arm = 0.0
    var ox = 0.0
    var oy = 0.0
    var rot = 0.0
    var sq = 0.0
    var big = 0.0
    var kx = 0.0
    var flinch = 0.0

    /** Where it froze. */
    var fz: Spot? = null

    /** Wobble, how fast, and how far it leans. */
    var j = 0.0
    var jv = 0.0
    var ln = 0.0
}

internal class Tooth(val i: Int, var pow: Double) {
    var rec = 0.0
    var flash = 0.0
    var goo = 0.0
    var jump = 0.0
    var tag = 0.0

    /** Where it points. None until it has shot. */
    var a = Double.NaN
}

internal class Shot(
    override var x: Double, override var y: Double, val vx: Double, val vy: Double, var r: Double, var big: Boolean, val i: Int,
    var a: Double = 0.0, val mega: Boolean = false, var can: Boolean = false,
) : Placed {
    var dead = false
    fun copy(vx: Double, vy: Double) = Shot(x, y, vx, vy, r, big, i, a, mega, can)
}

/** Sparks and confetti. */
internal class Speck(
    var x: Double, var y: Double, val vx: Double, var vy: Double, val c: Long, var a: Double,
    val r: Double = 0.0, val l: Double = 0.0, val g: Double = 520.0, val q: Double = 0.0,
)

internal class Candy(
    val sx: Double, val sy: Double, override var x: Double, override var y: Double, val to: Int, var k: Double, var a: Double,
    val d: Double, val e: Int, val r: Double,
) : Placed {
    var vx = 0.0
    var vy = 0.0
    var back = false
    var dead = false
}

internal class Bug(
    override var x: Double, override var y: Double, val to: Int, var d: Int, val k: Int, var hp: Int, var p: Double, var hit: Double,
) : Placed {
    var bite = 0.0
}

internal class Word(val t: String, val x: Double, val y: Double, val c: Long, val s: Double, var a: Double)

internal class Foam(val x: Double, val y: Double, val r: Double, var a: Double, val c: Long = WHITE, val q: Double = 0.0)

/** Drawn anew for each battle: the place, the villain's mood, gold, who helps and in which order things come. */
internal class Surprise(
    val place: Int = 0, val night: Boolean = false, val mood: Int = 0, val gold: Boolean = false, val help: Int = -1, val pal: Int = 8,
    val at: Double = 0.0, val off: Int = 0, val step: Int = 1,
) {
    var done = false
}

internal class WarriorPower(val i: Int, var t: Double, var n: Int, val d: Double, var x: Double, var y: Double) {
    var sp = false
    val R = mutableListOf<Rocket>()
    var tug = 0.0
}

internal class Rocket(var x: Double, var y: Double, var a: Double, val k: Int, var t: Double) {
    var dead = false
}

/** The villain hides and peeks out. */
internal class Peek(var t: Double, var i: Int, var got: Int, val o: Int) {
    var hit = false
    var x = 0.0

    /** How far it is out, from 0 to 1. */
    var up = 0.5
}

internal class PowerUp(val k: Int, var a: Double, var x: Double, var y: Double)

internal class Boost(val k: Int, var t: Double) {
    var d = 0.0
    var x = 0.0
    var y = 0.0
}

/** Each villain's own attack: what flies at the teeth, and how many got through. */
internal class Special(val k: Int, val I: MutableList<Target>, var t: Double, val n: Int, var help: Double, val lim: Double) {
    var lost = 0
}

internal class Target(
    override var x: Double, override var y: Double, var r: Double, var hp: Int, val top: Int, var a: Double,
    val i: Int = 0, val to: Int = 0, val v: Double = 0.0, val real: Boolean = false, val x0: Double = 0.0, val dx: Double = 0.0, val d: Int = 1,
) : Placed {
    var hit = 0.0
    var ang = 0.0
    var k = 0.0
    var b = 0.0
    var dead = false
    var mg: Shot? = null
}

internal class Helper(val k: Int, var t: Double, val b: Int) {
    /** None until it has moved. */
    var x = Double.NaN
    var y = 0.0
    val B = mutableListOf<Gift>()
    val done = MutableList(5) { false }
    var hit = false
    var hop = false
    var said = false
    var txt: String? = null
}

internal class Gift(var x: Double, var y: Double, var t: Double, val x0: Double, val y0: Double) {
    var dead = false
}

/** A finger: where it is, where the warriors aim for it, how full its mega bubble is, and what it holds on to. */
internal class Aim(val id: Long, override var x: Double, override var y: Double, val side: Int) : Placed {
    var tx = x
    var ty = y
    var ld = 0.0
    var lk: Placed? = null
}

internal class HighFive(var t: Double, var l: Boolean, var r: Boolean) {
    var on = 0.0
}

internal class Entrance(var t: Double, val k: Int) {
    var o = Shift(0.0, 0.0, 0.0, 0.0)
}

internal class Shift(val x: Double, val y: Double, val r: Double, val s: Double)

/** Dirt on the villain. It goes away spot by spot as the kid brushes. */
internal class Blob(val z: Int, val x: Double, val y: Double, val r: Double, val k: Int, var n: Int)

internal class Cleaned(val z: Int, var t: Double)

internal class Talk(val bank: String, val who: String, val id: String, val text: String, var end: Double, val pri: Int, val t: Double)

/** Said as soon as nobody talks. */
internal class Cue(val who: String, val key: String, val pri: Int, val at: Double) {
    operator fun component1() = who
    operator fun component2() = key
    operator fun component3() = pri
    operator fun component4() = at
}

internal class Bubble(val text: String, val t: Double, val end: Double)

internal class Met(val i: Int, val at: Double)
