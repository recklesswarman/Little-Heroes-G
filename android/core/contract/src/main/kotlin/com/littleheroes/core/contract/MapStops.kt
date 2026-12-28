package com.littleheroes.core.contract

import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** The four lands of the island, in the order of the day. */
enum class DayPart { Morning, Afternoon, Evening, Bedtime }

/**
 * Kotlin port of the order in src/utils/dynamicWaypoints.js: which chores are stops on the map, in which
 * part of the day, and in which order. MapStopsTest compares it with the web's own code. Where a stop
 * stands is the app's own: its island is a drawing, not the web's 3D one.
 */
object MapStops {
    class Chore(
        val id: String,
        val title: String,
        val timeWindow: String = "",
        val isFromCalendar: Boolean = false,
        /** A parent gave it to this kid by name. */
        val isAssigned: Boolean = false,
    )

    class Stop(val id: String, val part: DayPart, val isBedtimeStory: Boolean)

    /** A chore that every family has, with its fixed place in the day. */
    class Usual internal constructor(val id: String, val title: String, val choreKey: String, val part: DayPart, val step: Int)

    private val usual: List<Usual> by lazy {
        WebData.load("map_stops").jsonArray.map { it.jsonObject }.map { stop ->
            fun word(key: String) = stop.getValue(key).jsonPrimitive.content
            Usual(
                word("id"), word("title"), word("choreKey"),
                DayPart.entries.first { it.name.equals(word("category"), ignoreCase = true) }, word("stepNumber").toInt(),
            )
        }
    }
    private val homework by lazy { LedgerIds.getTaskAliasGroup("homework").toSet() }

    private class Placed(val stop: Stop, val focusRank: Int, val subRank: Int, val index: Int)

    /** [chores] are today's, the household's chores before its habits. [focus] is what a parent chose to work on. */
    fun of(chores: List<Chore>, isEasy: Boolean, focus: List<String>): List<Stop> {
        val used = mutableSetOf<String>()
        val shown = chores.distinctBy { it.id }.filterNot { isEasy && it.isHiddenForYoungKids() }
        return shown.mapIndexed { index, chore ->
            val aliases = LedgerIds.getTaskAliasGroup(chore.id)
            val place = usual.firstOrNull { it.id !in used && (it.id in aliases || it.choreKey in aliases) }?.also { used += it.id }
            val isStory = place?.id == BEDTIME
            Placed(
                Stop(chore.id, place?.part ?: chore.part(), isStory),
                focusRank = if (!isStory && FocusHabits.match(chore.id, chore.title, focus, place) != null) 0 else 1,
                subRank = when {
                    isStory -> 999
                    place != null -> place.step
                    chore.isCalendar() -> 50
                    else -> 100 + index
                },
                index,
            )
        }.sortedWith(compareBy({ it.stop.part }, { it.focusRank }, { it.subRank }, { it.index })).map { it.stop }
    }

    private fun Chore.isCalendar() = isFromCalendar || id.startsWith("cal_")

    /** isHiddenByAgeTier: the usual homework isn't for the youngest, unless a parent says so. */
    private fun Chore.isHiddenForYoungKids() =
        !isAssigned && !id.startsWith("task_") && !id.startsWith("cal_") && LedgerIds.getTaskAliasGroup(id).any { it in homework }

    private val lateEvening = Regex("7:30\\s*pm|8:\\d{2}\\s*pm|9:\\d{2}\\s*pm")
    private val evening = Regex("[3-6]:\\d{2}\\s*pm")
    private val morning = Regex("\\bam\\b")

    /** resolveChoreBiome */
    private fun Chore.part(): DayPart {
        val time = timeWindow.lowercase()
        fun says(vararg words: String) = words.any { it in time }
        return when {
            isCalendar() -> DayPart.Evening
            says("bedtime", "sleep", "night") || lateEvening.containsMatchIn(time) -> DayPart.Bedtime
            says("evening", "tonight", "dinner", "after school") || evening.containsMatchIn(time) -> DayPart.Evening
            says("morning", "wake", "breakfast") || morning.containsMatchIn(time) -> DayPart.Morning
            else -> DayPart.Afternoon
        }
    }

    private const val BEDTIME = "wp_bedtime"
}
