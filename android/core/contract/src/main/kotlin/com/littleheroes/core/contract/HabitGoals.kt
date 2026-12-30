package com.littleheroes.core.contract

import java.time.LocalDate

/**
 * What the app needs of shared/ledger/habitGoals.js to show a goal for days in a row. Which days count, and when
 * a goal is reached, only the server decides. HabitGoalsTest compares this with the web's own code.
 */
object HabitGoals {
    const val MAX_DAYS = 7

    /** The Studio used to save the toys chore under a name that no chore has. */
    fun goalHabitId(habitId: String?): String = if (habitId == "tidy_toys") "clean_toys" else habitId.orEmpty().ifEmpty { "brush_teeth" }

    /** Days from before the server counted. The row joins on to them at [day]. */
    data class Carried(val count: Int, val day: String)

    /** Today not done yet, and a day that waits for a parent, are not missed days. Dates are like 2026-12-29. */
    fun daysInARow(days: Set<String>, waiting: Set<String>, carried: Carried?, isReached: Boolean, targetDays: Int, today: String): Int {
        if (isReached) return targetDays
        val open = waiting + today
        var count = 0
        var day = today
        while (true) {
            if (day in days) count++
            // This day is never a missed one.
            if (day == carried?.day) return (count + carried.count).coerceIn(0, targetDays - 1)
            if (day !in days && day !in open) return count.coerceIn(0, targetDays - 1)
            day = LocalDate.parse(day).minusDays(1).toString()
        }
    }
}
