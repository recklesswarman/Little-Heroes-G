package com.littleheroes.feature.learning.read

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.littleheroes.core.voice.Ears
import com.littleheroes.core.voice.Heard

internal enum class Mark { None, Heard, Missed }

/** One sentence that a kid reads out loud. [onMiss] and [onGood] are called when a try ends. */
internal class ReadingTry(
    sentence: String,
    private val ears: Ears,
    isDone: Boolean,
    private val onMiss: () -> Unit,
    private val onGood: () -> Unit,
) {
    enum class Step {
        Ready,
        Listening,

        /** Asks kindly before Android's own question comes up. */
        MayI,
        MicrophoneOff,

        /** Without the microphone: a kid taps each word while reading. */
        Tapping,
        Good,
    }

    val sentence = sentence.trim()
    val words = this.sentence.split(Regex("\\s+"))
    var step by mutableStateOf(if (isDone) Step.Good else Step.Ready)
        private set
    var marks by mutableStateOf(words.map { if (isDone) Mark.Heard else Mark.None })
        private set

    /** The last try ended without a word. */
    var heardNothing by mutableStateOf(false)
        private set

    /** Tapping because this tablet can't listen, and not because the kid wanted to. */
    var cantListen by mutableStateOf(false)
        private set
    val missed get() = words.filterIndexed { i, _ -> marks[i] == Mark.Missed }
    val hasTried get() = heardNothing || missed.isNotEmpty()

    fun read() {
        when {
            !ears.canListen -> tapInstead(cantListen = true)
            !ears.isAllowed -> step = Step.MayI
            else -> listen()
        }
    }

    fun microphoneAnswered(isAllowed: Boolean) {
        if (isAllowed) listen() else step = Step.MicrophoneOff
    }

    fun tapInstead(cantListen: Boolean = false) {
        this.cantListen = cantListen
        marks = words.map { Mark.None }
        step = Step.Tapping
    }

    fun startOver() = tapInstead(cantListen)

    fun tapped(word: Int) {
        if (step != Step.Tapping) return
        marks = marks.toMutableList().also { it[word] = Mark.Heard }
        if (marks.all { it == Mark.Heard }) good()
    }

    private fun listen() {
        marks = words.map { Mark.None }
        heardNothing = false
        step = Step.Listening
        ears.listen(::heard)
    }

    /** The kid is done, or the time is up. */
    fun done() {
        if (step == Step.Listening) ears.stop()
    }

    /** The kid left. Nothing that was said is used. */
    fun leave() {
        ears.stop(forget = true)
        if (step == Step.Listening) step = Step.Ready
    }

    private fun heard(heard: Heard) {
        if (step != Step.Listening) return
        when (heard) {
            Heard.CantListen -> tapInstead(cantListen = true)
            Heard.NotAllowed -> step = Step.MicrophoneOff
            is Heard.Words -> {
                val reading = Reading.of(sentence, heard.text)
                if (reading.isGood) {
                    good()
                } else {
                    step = Step.Ready
                    heardNothing = !reading.heardAnything
                    // A word with a dash in it is two to read, but one on the screen.
                    if (reading.heardAnything) marks = marksFor(reading.heard)
                    onMiss()
                }
            }
        }
    }

    private fun marksFor(heard: List<Boolean>): List<Mark> {
        var at = 0
        return words.map { word ->
            val parts = Reading.words(word).size
            val all = heard.subList(at, (at + parts).coerceAtMost(heard.size)).all { it }
            at += parts
            if (all) Mark.Heard else Mark.Missed
        }
    }

    private fun good() {
        marks = words.map { Mark.Heard }
        step = Step.Good
        onGood()
    }
}
