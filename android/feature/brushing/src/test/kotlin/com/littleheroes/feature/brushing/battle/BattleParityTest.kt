package com.littleheroes.feature.brushing.battle

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Plays the same battles as the web's engine, with the same luck and the same fingers, and compares
 * where everything is on every frame and every stroke on some of them.
 */
class BattleParityTest {
    @Test
    fun everyVillainAloneOrTogetherOnBothShapesOfScreen() {
        for (boss in BOSS.indices) {
            compare(
                Scenario(
                    seed = 100 + boss, boss = boss, duo = boss % 2 == 1, level = listOf("easy", "medium", "hard")[boss % 3], golden = boss % 5 == 2,
                    night = boss % 4 == 3, wide = if (boss % 3 == 1) 800 else 1340, high = if (boss % 3 == 1) 1340 else 800, floss = if (boss % 6 == 0) 9 else 0,
                ),
            )
        }
    }

    @Test
    fun aLongBattleNobodyTouches() = compare(Scenario(seed = 7, boss = 7, total = 120, hasTouches = false))

    @Test
    fun aVillainThatGotAwayAndOneAParentNamed() {
        compare(Scenario(seed = 8, boss = 4, isAway = true))
        compare(Scenario(seed = 9, boss = 2, name = "Captain Goo", every = 90))
        // Stands in for the Plaque Kraken, so it must not bring up tentacles.
        compare(Scenario(seed = 11, boss = 1, total = 120, name = "Grumpy Cocoa Cube", every = 90))
        // Long enough to see the Slushie's ice cubes and its frozen teeth.
        compare(Scenario(seed = 12, boss = 14, total = 120, hasTouches = false, every = 30))
        compare(Scenario(seed = 10, boss = 11, isCalm = true, every = 90))
    }

    @Test
    fun aStrongerWeaponHitsHarderButTheBattleIsAsLong() {
        fun fight(hitBonus: Int) = BattleEngine(RecordingArt { }, Silent, chance = Seeded(3)::next).apply {
            fit(1280.0, 800.0)
            prepare("medium", golden = false, shieldBonus = 0.0, hitBonus = hitBonus)
            hurt(g.boss.x, g.boss.y, big = true)
        }
        val plain = fight(0)
        val strong = fight(20)
        val hit = plain.g.words.last().t.toInt()
        assertEquals((hit * 1.2).roundToInt(), strong.g.words.last().t.toInt())
        assertTrue(strong.g.words.last().t.toInt() > hit)
        assertEquals(plain.g.boss.hp, strong.g.boss.hp, 0.0)
        assertEquals(plain.clock, strong.clock, 0.0)
    }

    private data class Scenario(
        val seed: Int, val boss: Int, val duo: Boolean = false, val level: String = "medium", val golden: Boolean = false, val night: Boolean = false,
        val wide: Int = 1280, val high: Int = 800, val floss: Int = 0, val total: Int = 60, val hasTouches: Boolean = true, val isAway: Boolean = false,
        val name: String? = null, val isCalm: Boolean = false, val every: Int = 45,
    ) {
        fun json() = """{"seed":$seed,"boss":$boss,"duo":$duo,"level":"$level","golden":$golden,"night":$night,"size":[$wide,$high],"floss":$floss,""" +
            """"total":$total,"touches":$hasTouches,"ending":"${if (isAway) "away" else "win"}","name":${name?.let { "\"$it\"" }},"calm":$isCalm,"every":$every}"""
    }

    private fun compare(scenario: Scenario) {
        val drawn = mutableListOf<List<Any>>()
        var isRecording = false
        val random = Seeded(scenario.seed)
        val engine = BattleEngine(
            art = RecordingArt(told = { drawn += it }) { if (isRecording) drawn += it }, sound = Silent, calm = scenario.isCalm,
            state = BattleState(boss = scenario.boss, duo = scenario.duo, hero = "Ace", mate = "Bo"),
            level = scenario.level, golden = scenario.golden, night = scenario.night, shieldBonus = 2.0, chance = random::next,
        )
        engine.fit(scenario.wide.toDouble(), scenario.high.toDouble())
        engine.nameVillain(scenario.boss, scenario.name)
        val pen = RecordingPen("stage") { if (isRecording) drawn += it }

        val web = play(scenario.json())
        var at = 0
        var frame = 0
        while (at < web.size) {
            val line = web[at++]
            when (val kind = line[0].jsonPrimitive.content) {
                "do" -> engine.act(line.drop(1).map { it.jsonPrimitive })
                "frame" -> {
                    engine.tick(1.0 / 30)
                    frame++
                    val where = "$scenario, frame $frame (${"%.2f".format(engine.g.t)} s)"
                    assertSame(where, line, listOf<Any>("frame", frame, random.count) + engine.facts() + line.last().jsonPrimitive.int)
                    isRecording = line.last().jsonPrimitive.int == 1
                    drawn.clear()
                    pen.setTransform(1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
                    engine.draw(pen)
                    isRecording = false
                    drawn.forEachIndexed { i, mine -> assertSame("$where, stroke $i after ${drawn.getOrNull(i - 1)}", web[at++], mine) }
                }
                else -> fail("$scenario, frame $frame: the web also draws $kind ${line.drop(1)}")
            }
        }
        assertTrue("$scenario: too short, $frame frames", frame > 300)
    }

    private fun BattleEngine.act(what: List<JsonPrimitive>) {
        fun number(i: Int) = what[i].double
        when (what[0].content) {
            "down" -> down(what[1].long, Spot(number(2), number(3)))
            "move" -> move(what[1].long, Spot(number(2), number(3)))
            "lift" -> lift(what[1].long)
            "begin" -> begin(what[1].int)
            "startFloss" -> startFloss(what[1].int)
            "setClock" -> setClock(what[1].int)
            "setBrushing" -> setBrushing(what[1].booleanOrNull ?: (what[1].int == 1))
            "useBlast" -> useBlast()
            "useShield" -> useShield()
            "hit" -> hit()
            "set" -> state.view = what[2].content
            else -> fail("What is $what?")
        }
    }

    private fun BattleEngine.facts(): List<Any> = g.run {
        listOf(
            t, boss.x, boss.y, boss.hp, boss.m, shots.size, fx.size, candy.size, bugs.size, words.size, stick.size, conf.size, combo, blast, shield, up,
            shell, end, talk?.id ?: "", cap?.text ?: "", sp?.k ?: -1, if (peek != null) 1 else 0, tp?.i ?: -1, hp?.k ?: -1, stats.stars,
        )
    }

    private fun assertSame(where: String, web: List<JsonElement>, mine: List<Any>) {
        val isSame = web.size == mine.size && web.zip(mine).all { (theirs, ours) ->
            val it = theirs.jsonPrimitive
            when {
                it.isString || ours is String -> it.isString && it.content == ours
                else -> {
                    val number = (ours as Number).toDouble()
                    abs(it.double - number) <= max(1e-4, abs(number) * 1e-6)
                }
            }
        }
        if (!isSame) assertEquals(where, web.joinToString(), mine.joinToString())
    }

    private fun play(scenario: String): List<JsonArray> {
        val script = generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "scripts/android/play-battle.mjs") }.first { it.exists() }
        val node = ProcessBuilder("node", script.path, scenario).redirectError(ProcessBuilder.Redirect.INHERIT).start()
        val lines = node.inputStream.bufferedReader().useLines { all -> all.map { Json.parseToJsonElement(it).jsonArray }.toList() }
        assertEquals("play-battle.mjs", 0, node.waitFor())
        return lines
    }
}

internal object Silent : BattleSound {
    override fun play(bank: String, line: String, volume: Double, speed: Double): Voice? = null
    override fun prepare(bank: String) = Unit
    override fun speak(bank: String, text: String) = Unit
}

/** `seeded` in play-battle.mjs. */
internal class Seeded(seed: Int) {
    private var a = seed
    var count = 0
        private set

    fun next(): Double {
        count++
        a += 0x6d2b79f5
        var t = a
        t = (t xor (t ushr 15)) * (t or 1)
        t = t xor (t + (t xor (t ushr 7)) * (t or 61))
        return (t xor (t ushr 14)).toUInt().toDouble() / 4294967296.0
    }
}
