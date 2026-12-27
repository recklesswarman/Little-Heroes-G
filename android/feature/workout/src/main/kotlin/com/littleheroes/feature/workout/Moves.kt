package com.littleheroes.feature.workout

import com.littleheroes.core.contract.WebData
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import java.time.LocalDate
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/** Something a coach says. The seconds are places in the recording [file]. */
internal data class Line(val file: String, val start: Double, val length: Double, val text: String? = null)

/** One of the eight moves, with its own dinosaur coach. The words and recordings are the web's. */
internal class Move(
    val index: Int,
    val id: String,
    val name: String,
    val coach: String,
    val picture: String,
    val beatsPerMinute: Int,
    val intro: Line,
    /** By the second of a 60 second move, counting down. */
    private val cues: List<Pair<Int, Line>>,
    val cheer: Line,
    /** It pays a little more pet XP today. */
    val isOfTheDay: Boolean,
) {
    /** What to say when [left] seconds of [length] are left. */
    fun cueAt(left: Int, length: Int): Line? = cues.lastOrNull { (at, _) -> secondFor(at, length) == left }?.second
}

/** As scaleCadenceTimestamp on the web. */
internal fun secondFor(at: Int, length: Int): Int = when (at) {
    60 -> length
    10, 3 -> at // These two say how many seconds are left.
    30 -> (length + 1) / 2
    else -> max(2, (at / 60.0 * length).roundToInt())
}

/** How long a move lasts, and what it pays. */
internal enum class Pace(private val key: String, val level: String) {
    Short("toddler", "easy"),
    Middle("junior", "medium"),
    Long("titan", "hard"),
    ;

    private val web by lazy { lengths.getValue(key).jsonObject }
    val seconds by lazy { web.getValue("duration").jsonPrimitive.int }
    val coins by lazy { web.getValue("coins").jsonPrimitive.long }
    val sparks by lazy { web.getValue("sparks").jsonPrimitive.long }
    private val xp by lazy { web.getValue("xp").jsonPrimitive.long }

    /** The day's own move pays a quarter more, unless it is one of all eight. */
    fun petXp(move: Move, isOneMove: Boolean): Long = if (isOneMove && move.isOfTheDay) (xp * 1.25).roundToLong() else xp

    companion object {
        private val lengths by lazy { WebData.load("workout_lengths").jsonObject }

        /** Until the kid chooses. */
        fun forLevel(level: String?) = entries.firstOrNull { it.level == level } ?: Middle
    }
}

/** What every coach can say, from coach.webm. */
internal object CoachLines {
    private val clips by lazy { WebData.load("workout_coach_clips").jsonObject }
    private val words by lazy { WebData.load("workout_coach_lines").jsonObject }

    operator fun get(name: String): Line = line("coach", clips.getValue(name), words[name]?.jsonPrimitive?.content)

    /** "Next up, …", after the move at [index]. */
    fun next(index: Int) = get("n${index + 1}")
}

private fun line(file: String, clip: JsonElement, text: String?): Line {
    val (start, length) = clip.jsonArray.map { it.jsonPrimitive.double }
    return Line(file, start, length, text)
}

private fun JsonElement.text(key: String) = jsonObject.getValue(key).jsonPrimitive.content

internal fun loadMoves(today: LocalDate): List<Move> {
    val clips = WebData.load("workout_move_clips").jsonArray
    val pets = WebData.load("pets").jsonArray
    val coachOfTheDay = pets[today.dayOfYear % 8].text("id") // As getDailyRotatingPetCoach.
    return WebData.load("dino_workouts").jsonArray.mapIndexed { index, web ->
        val coachId = web.text("coachId")
        val says = web.jsonObject.getValue("audioCues")
        val own = clips[index].jsonArray
        val timeline = web.jsonObject.getValue("cadenceTimeline").jsonArray
        Move(
            index = index,
            id = web.text("id"),
            name = web.text("name"),
            coach = web.text("coachName"),
            picture = "/" + pets.first { it.text("id") == coachId }.text("avatar"),
            beatsPerMinute = web.text("tempoBpm").toInt(),
            intro = line("move-$index", own.first(), says.text("intro")),
            // The last one counts down, and any coach says it.
            cues = timeline.mapIndexed { nth, cue ->
                val at = cue.text("at").toInt()
                at to if (at == 3) CoachLines["f3"] else line("move-$index", own[nth + 1], cue.text("cue"))
            },
            cheer = line("move-$index", own.last(), says.text("finalCheer")),
            isOfTheDay = coachId == coachOfTheDay,
        )
    }
}
