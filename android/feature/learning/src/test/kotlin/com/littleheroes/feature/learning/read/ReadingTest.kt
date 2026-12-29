package com.littleheroes.feature.learning.read

import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.voice.Ears
import com.littleheroes.core.voice.Heard
import com.littleheroes.feature.learning.quiz.LearningGame
import com.littleheroes.feature.learning.read.ReadingTry.Step
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Hears whatever the test says. */
class FakeEars(override var canListen: Boolean = true, override var isAllowed: Boolean = true) : Ears {
    private var onHeard: ((Heard) -> Unit)? = null
    var isStopped = false
        private set
    val isListening get() = onHeard != null

    override fun listen(onHeard: (Heard) -> Unit) {
        this.onHeard = onHeard
        isStopped = false
    }

    override fun stop(forget: Boolean) {
        isStopped = true
        if (forget) onHeard = null
    }

    fun hear(text: String) = answer(Heard.Words(text))

    fun answer(heard: Heard) {
        val tell = onHeard
        onHeard = null
        tell?.invoke(heard)
    }
}

class ReadingTest {
    /** The right column is what scoreReading in src/services/readAlongService.js said for the same words. */
    @Test
    fun `words count as on the web`() {
        listOf(
            Triple("I see a cat.", "i sea a cat", "1111+"),
            Triple("I see a cat.", "I see a cut", "1110+"),
            Triple("We go up.", "we go", "110-"),
            Triple("The cat sat on the mat.", "the cat sat on mat", "111101+"),
            Triple("The cat sat on the mat.", "um the cat the cat sat on", "111100-"),
            Triple("My little brother loves to play outside.", "my litle brother love to play outside", "1110111+"),
            Triple("He has 2 hats.", "he has to hats", "1111+"),
            Triple("Can you help me find it?", "", "000000-"),
            Triple("A well-made hat is here.", "a well made hat is hear", "111111+"),
            Triple("Don't run!", "don’t run", "11+"),
            Triple("One two three.", "1 2 3", "111+"),
        ).forEach { (sentence, spoken, web) ->
            val reading = Reading.of(sentence, spoken)
            assertEquals("$sentence | $spoken", web, reading.heard.joinToString("") { if (it) "1" else "0" } + if (reading.isGood) "+" else "-")
        }
        assertFalse(Reading.of("", "hello").isGood)
    }

    @Test
    fun `every sentence can be read well`() {
        val game = LearningGame.all.single { it.readsAloud }
        LearningLevel.entries.flatMap { game.questionsFor(it, emptyList(), "Rex") }.forEach { assertTrue(Reading.of(it.sentence!!, it.sentence!!).isGood) }
    }

    private val ears = FakeEars()
    private val log = mutableListOf<String>()
    private fun reading(sentence: String = "The well-made hat is on.") = ReadingTry(sentence, ears, isDone = false, { log += "miss" }, { log += "good" })

    @Test
    fun `a try that isn't right marks the words, and the next one counts anew`() {
        val reading = reading()
        reading.read()
        assertEquals(Step.Listening, reading.step)
        ears.hear("the well hat")
        assertEquals(listOf("well-made", "is", "on."), reading.missed)
        assertEquals(Step.Ready, reading.step)
        reading.read()
        assertTrue(reading.missed.isEmpty())
        ears.hear("the well made hat is on")
        assertEquals(Step.Good, reading.step)
        assertEquals(listOf("miss", "good"), log)
    }

    @Test
    fun `silence is no mistake in any one word`() {
        val reading = reading()
        reading.read()
        ears.hear("")
        assertTrue(reading.heardNothing && reading.hasTried)
        assertTrue(reading.missed.isEmpty())
    }

    @Test
    fun `it asks kindly first, and works without the microphone`() {
        ears.isAllowed = false
        val reading = reading("We go up.")
        reading.read()
        assertEquals(Step.MayI, reading.step)
        assertFalse(ears.isListening)
        reading.microphoneAnswered(false)
        assertEquals(Step.MicrophoneOff, reading.step)
        reading.tapInstead()
        repeat(2) { reading.tapped(it) }
        assertEquals(Step.Tapping, reading.step)
        reading.tapped(2)
        assertEquals(Step.Good, reading.step)
        assertEquals(listOf("good"), log)
    }

    @Test
    fun `a tablet that can't listen goes to tapping`() {
        ears.canListen = false
        assertTrue(reading().apply { read() }.let { it.step == Step.Tapping && it.cantListen })
        ears.canListen = true
        val late = reading().apply { read() }
        ears.answer(Heard.CantListen)
        assertEquals(Step.Tapping, late.step)
    }

    @Test
    fun `leaving forgets what was said`() {
        val reading = reading()
        reading.read()
        reading.leave()
        assertFalse(ears.isListening)
        ears.hear("the well made hat is on")
        assertEquals(Step.Ready, reading.step)
        assertTrue(log.isEmpty())
    }
}
