package com.littleheroes.feature.insights

import com.littleheroes.core.data.Records
import com.littleheroes.core.data.TaskStatus
import java.time.LocalDate
import kotlin.math.roundToInt

/** The web's day has these four core routines for each kid (`aggregateMetrics` in src/components/ParentAnalyticsCharts.js). */
private const val ROUTINES_A_DAY = 4

/** [percent] is null for a day with no record. */
internal data class DayDone(val day: LocalDate, val percent: Int?)

/** [minutes] is null for a day before the family's minutes were kept. */
internal data class DayPlayed(val day: LocalDate, val minutes: Int?)

internal data class Progress(
    val points: Long,
    val coins: Long,
    val streak: Int,
    val days: List<DayDone>,
    val earnedMinutes: Long,
    val usedToday: Int,
    val dayLimit: Int,
    val played: List<DayPlayed>,
)

/**
 * One kid, or all of them when [kidId] is null, over [length] days up to today. Only what the
 * records say: the days before the first record have none.
 */
internal fun Records.progress(kidId: String?, length: Int): Progress {
    val who = kids.filter { kidId == null || it.kid.id == kidId }
    val rates = kids.associate { it.kid.id to it.minutesPerPoint }
    // Any record, also another kid's or a refused one, shows that records were kept that day.
    val first = tasks.minOfOrNull { it.day }
    val done = tasks.filter { it.status == TaskStatus.Done && (kidId == null || it.kidId.isEmpty() || it.kidId == kidId) }
    val range = (length - 1 downTo 0).map { today.minusDays(it.toLong()) }
    val perDay = done.groupingBy { it.day }.eachCount()
    val days = range.map { day ->
        DayDone(
            day,
            if (first == null || day < first) null
            else ((perDay[day] ?: 0) * 100.0 / (ROUTINES_A_DAY * who.size.coerceAtLeast(1))).roundToInt().coerceAtMost(100),
        )
    }
    val earned = done.filter { it.day >= range.first() && it.day <= today }
        .sumOf { it.points * (rates[it.kidId] ?: who.firstOrNull()?.minutesPerPoint ?: 2) }
    return Progress(
        points = who.sumOf { it.points },
        coins = who.sumOf { it.coins },
        streak = who.maxOfOrNull { it.streak } ?: 0,
        days = days,
        earnedMinutes = earned,
        usedToday = who.sumOf { it.usedToday },
        dayLimit = who.sumOf { it.dayLimit },
        played = range.map { day ->
            // A kid whose record starts later doesn't hide what the others played.
            val used = who.mapNotNull { if (day == today) it.usedToday else it.usedOn(day) }
            DayPlayed(day, used.takeIf { it.isNotEmpty() }?.sum())
        },
    )
}
