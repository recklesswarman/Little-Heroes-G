package com.littleheroes.feature.workout

import com.littleheroes.core.contract.WebData
import com.littleheroes.core.sound.RATE
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import kotlin.math.abs

/** Remembers what was asked of it. [isTalking] is up to the test. */
internal class QuietSound : WorkoutSound {
    override var isTalking = false
    override var isVoiceOn = true
    override var isMusicOn = true
    val said = mutableListOf<List<Line>>()
    var tempo: Int? = null
    override fun prepare(move: Move) = Unit
    override fun say(lines: List<Line>) {
        said += lines
    }
    override fun beat(beatsPerMinute: Int?) {
        tempo = beatsPerMinute
    }
}

class WorkoutSessionTest {
    private val moves = loadMoves(LocalDate.of(2026, 1, 1))
    private val sound = QuietSound()
    private val paid = mutableSetOf<String>()
    private val done = mutableListOf<String>()
    private val session = WorkoutSession(moves, sound, { it.id in paid }, { done += it.id })
    private val state get() = session.state
    private fun ticks(count: Int) = repeat(count) { session.tick() }
    private fun clip(name: String) = CoachLines[name]

    /** From Start to the first second of the move. */
    private fun go() {
        session.begin()
        ticks(5)
        assertEquals(Stage.Go, state.stage)
    }

    @Test
    fun `the eight moves are the web's, and one is today's`() {
        assertEquals(WebData.load("dino_workouts").jsonArray.map { it.jsonObject.getValue("id").jsonPrimitive.content }, moves.map { it.id })
        assertEquals(poses.size, moves.size + 1)
        assertEquals(listOf("Raptor"), moves.filter { it.isOfTheDay }.map { it.coach })
        assertEquals("/assets/pets/rex.webp", moves[3].picture)
        for (day in 1..8) assertEquals(1, loadMoves(LocalDate.of(2026, 3, day)).count { it.isOfTheDay })
    }

    @Test
    fun `no coach talks over the next line, at any length`() {
        for (move in moves) {
            for (pace in Pace.entries) {
                val cues = (pace.seconds downTo 1).mapNotNull { left -> move.cueAt(left, pace.seconds)?.let { left to it } }
                assertEquals(listOf(pace.seconds, 10, 3), listOf(cues.first(), cues[cues.size - 2], cues.last()).map { it.first })
                cues.zipWithNext().forEach { (now, after) -> assertTrue("${move.name} at ${now.first}", now.second.length <= now.first - after.first) }
            }
        }
    }

    @Test
    fun `it pays what the web pays`() {
        assertEquals(listOf(30, 45, 60), Pace.entries.map { it.seconds })
        assertEquals(listOf(40L, 50L, 70L), Pace.entries.map { it.coins })
        val today = moves.first { it.isOfTheDay }
        assertEquals(listOf(75L, 60L), listOf(true, false).map { Pace.Middle.petXp(today, isOneMove = it) })
        assertEquals(60L, Pace.Middle.petXp(moves[4], isOneMove = true))
        assertEquals(Pace.Long, Pace.forLevel("hard"))
        assertEquals(Pace.Middle, Pace.forLevel(null))
    }

    @Test
    fun `the countdown waits for the coach`() {
        sound.isTalking = true
        session.begin()
        ticks(4)
        assertEquals(listOf(listOf(moves[0].intro)), sound.said)
        assertEquals(4, state.count)
        sound.isTalking = false
        ticks(4)
        assertEquals(listOf("c3", "c2", "c1", "go").map { listOf(clip(it)) }, sound.said.drop(1))
        assertEquals(null, sound.tempo)
        ticks(1)
        assertEquals(Stage.Go, state.stage)
        assertEquals(moves[0].beatsPerMinute, sound.tempo)
        assertEquals(moves[0].cueAt(45, 45), state.caption)
    }

    @Test
    fun `a whole move ends with a cheer, water and the next coach`() {
        go()
        ticks(43)
        assertEquals(listOf(listOf(clip("f3")), listOf(clip("f2"))), sound.said.takeLast(2))
        ticks(2)
        assertEquals(Stage.Water, state.stage)
        assertEquals(listOf(moves[0].cheer, clip("water"), CoachLines.next(0)), sound.said.last())
        assertEquals(listOf("velociraptor_run"), done)
        assertEquals(null, sound.tempo)
        ticks(9)
        assertEquals(1, state.left)
        sound.isTalking = true
        ticks(3)
        assertEquals(Stage.Water, state.stage)
        sound.isTalking = false
        ticks(1)
        assertEquals(Stage.Ready to 1, state.stage to state.move)
    }

    @Test
    fun `the last move wins the trophy`() {
        session.chooseMove(7)
        go()
        session.skip()
        assertEquals(Stage.Trophy, state.stage)
        assertEquals(listOf(clip("trophy")), sound.said.last())
    }

    @Test
    fun `one move pays once a day`() {
        session.chooseAll(false)
        go()
        ticks(45)
        assertEquals(Stage.Done, state.stage)
        assertEquals(listOf(moves[0].cheer, clip("pay")), sound.said.last())
        paid += moves[0].id
        go()
        ticks(45)
        assertEquals(listOf(moves[0].cheer), sound.said.last())
    }

    @Test
    fun `a pause holds the clock and the music`() {
        go()
        session.pauseOrPlay()
        ticks(5)
        assertEquals(45, state.left)
        assertEquals(null, sound.tempo)
        assertEquals(clip("pause").text, state.caption?.text)
        session.pauseOrPlay()
        ticks(1)
        assertEquals(44, state.left)
        session.leave()
        ticks(1)
        assertEquals(44, state.left)
        assertEquals(null, sound.tempo)
    }

    @Test
    fun `the beat is even, soft and never empty`() {
        val beat = workoutBeat(120)
        assertEquals(RATE * 2, beat.size) // Eight steps of a quarter second.
        val loudest = beat.maxOf { abs(it.toInt()) } / 32767.0
        assertTrue("$loudest", loudest in 0.15..0.6)
        assertTrue(beat.toList().chunked(beat.size / 8).all { step -> step.any { abs(it.toInt()) > 1000 } })
    }
}
