package com.littleheroes.feature.settings

import android.text.format.DateFormat
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLocale
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import com.littleheroes.core.contract.SafetyEvent
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private fun dayOf(at: Long): LocalDate = Instant.ofEpochMilli(at).atZone(ZoneId.systemDefault()).toLocalDate()

@Composable
private fun dayWords(day: LocalDate, today: LocalDate): String = when (day) {
    today -> stringResource(R.string.log_today)
    today.minusDays(1) -> stringResource(R.string.log_yesterday)
    else -> {
        val locale = LocalLocale.current.platformLocale
        day.format(DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, "MMMd"), locale))
    }
}

/** "today at 7:42 PM", or null when nobody noted the time. */
@Composable
internal fun storyTime(at: Long, now: Instant): String? {
    if (at <= 0) return null
    val locale = LocalLocale.current.platformLocale
    val skeleton = if (DateFormat.is24HourFormat(LocalContext.current)) "Hm" else "hm"
    val clock = Instant.ofEpochMilli(at).atZone(ZoneId.systemDefault())
        .format(DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, skeleton), locale))
    return stringResource(R.string.log_day_at, dayWords(dayOf(at), dayOf(now.toEpochMilli())), clock)
}

/** "6 events, latest today". */
@Composable
internal fun logSummary(log: List<SafetyEvent>, now: Instant): String {
    if (log.isEmpty()) return stringResource(R.string.log_none)
    val events = pluralStringResource(R.plurals.log_events, log.size, log.size)
    val latest = log.first().at
    return if (latest <= 0) events else stringResource(R.string.log_latest, events, dayWords(dayOf(latest), dayOf(now.toEpochMilli())))
}
