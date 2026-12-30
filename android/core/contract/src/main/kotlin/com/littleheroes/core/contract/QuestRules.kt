package com.littleheroes.core.contract

import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.time.DateTimeException
import java.time.DayOfWeek
import java.time.LocalDate

/**
 * Kotlin port of the focus habits in shared/heroPersonalization.js: what a parent wants a kid to
 * work on comes first in the list. QuestRulesTest compares it with the web's own code.
 */
object FocusHabits {
    private class Matcher(val ids: Set<String>, words: String) {
        val pattern = Regex(words, RegexOption.IGNORE_CASE)
    }

    private val matchers = mapOf(
        "brushing_teeth" to Matcher(
            setOf(
                "morning_brush", "bedtime_brush", "brush_teeth_am", "brush_teeth_pm", "wp_morning_teeth", "wp_night_teeth",
                "brush_teeth", "teeth_am", "teeth_pm", "sugar_fortress_night_showdown", "toothbrush_adventure_battle",
            ),
            "brush|teeth|dental|floss",
        ),
        "cleaning_toys" to Matcher(
            setOf("clean_room", "clean_toys", "wp_tidy_room", "pajamas_tidy", "toys", "make_bed", "wp_wake_up"),
            "toy|clean|tidy|room",
        ),
        "healthy_meals" to Matcher(
            setOf("healthy_snack", "healthy_meals", "eat_veggies", "veggies"),
            "veggie|meal|eat|food|dinner|breakfast|lunch|fruit|snack|healthy",
        ),
        "drinking_water" to Matcher(setOf("drink_water", "wp_hydration", "water"), "water|hydrat|drink"),
        "reading_homework" to Matcher(setOf("homework", "homework_reading", "wp_homework", "reading"), "read|homework|book|study|phonics"),
        "bedtime_rest" to Matcher(
            setOf("sleep_on_time", "night_bedtime", "wp_bedtime", "bedtime_story", "sleep"),
            "bedtime|sleep|rest|wind[\\s_-]?down",
        ),
    )
    private val slug = Regex("^[a-z_]{2,32}$")
    private const val MOST = 6

    /** The kid's own habits, or else the household's, or else the web's default. */
    fun of(kid: List<Any?>?, household: List<Any?>?): List<String> =
        chosen(kid, household).ifEmpty { listOf("brushing_teeth", "cleaning_toys") }

    /** Empty when no parent chose any. */
    fun chosen(kid: List<Any?>?, household: List<Any?>?): List<String> = clean(kid).ifEmpty { clean(household) }

    private fun clean(list: List<Any?>?): List<String> =
        list.orEmpty().filterIsInstance<String>().map { it.trim().lowercase() }.filter { slug.matches(it) }.distinct().take(MOST)

    /** The first of [focus] that this chore is about, or null. [stop] is its usual place on the map. */
    fun match(id: String?, title: String?, focus: List<String>, stop: MapStops.Usual? = null): String? {
        val aliases = LedgerIds.getTaskAliasGroup(id.orEmpty()) + listOfNotNull(id, stop?.id, stop?.choreKey)
        val text = "${id.orEmpty()} ${title.orEmpty()} ${stop?.id.orEmpty()} ${stop?.title.orEmpty()}"
        return focus.firstOrNull { habit ->
            val matcher = matchers[habit]
            if (matcher == null) {
                habit.replace('_', ' ') in text.lowercase()
            } else {
                aliases.any { it in matcher.ids } || matcher.pattern.containsMatchIn(text)
            }
        }
    }
}

/** Kotlin port of schoolDayInfo in shared/schoolCalendar.js, for chores that rest when there is no school. */
object SchoolDays {
    private class DayOff(val date: String, val groups: List<String>?)

    private val calendar by lazy { WebData.load("school_calendar").jsonObject }
    private val daysOff by lazy {
        calendar.getValue("days").jsonArray.map { it.jsonObject }.map { day ->
            DayOff(day.getValue("date").jsonPrimitive.content, day["groups"]?.jsonArray?.map { it.jsonPrimitive.content })
        }
    }

    private fun edge(name: String) = calendar.getValue(name).jsonPrimitive.content

    /** [schoolGroup] is the kid's own `prek_k` or `elementary`. Without one the [age] decides. */
    fun isSchoolDay(day: String, age: Double?, schoolGroup: String?): Boolean {
        val date = try {
            LocalDate.parse(day)
        } catch (_: DateTimeException) {
            return false
        }
        if (date.dayOfWeek == DayOfWeek.SATURDAY || date.dayOfWeek == DayOfWeek.SUNDAY) return false
        val group = schoolGroup?.takeIf { it == "prek_k" || it == "elementary" }
            ?: if (age != null && age > 0 && age <= 5) "prek_k" else "elementary"
        val first = edge(if (group == "prek_k") "firstDayPreK" else "firstDay")
        val last = edge("lastDay")
        val summerBefore = day < first && day >= "${first.take(4)}-07-01"
        val summerAfter = day > last && day <= "${last.take(4)}-08-31"
        return !summerBefore && !summerAfter && daysOff.none { it.date == day && (it.groups == null || group in it.groups) }
    }
}
