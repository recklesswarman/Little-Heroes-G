package com.littleheroes.feature.security

import android.content.Context
import android.text.format.DateFormat
import android.text.format.DateUtils
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import java.time.Duration
import java.time.Instant
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Clock times the way this phone shows them. */
internal class Clock(val is24Hour: Boolean, private val locale: Locale) {
    /** "9:00 PM" or "21:00". */
    fun full(time: LocalTime) = format(time, if (is24Hour) "Hmm" else "hmma")

    /** "9 PM" when there are no minutes to show. */
    fun short(time: LocalTime) = if (is24Hour || time.minute != 0) full(time) else format(time, "ha")

    // "9 PM" must not be split over two lines, and the app's fonts lack Android's narrow space.
    private fun format(time: LocalTime, skeleton: String) = time
        .format(DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, skeleton), locale))
        .replace('\u202F', '\u00A0')
        .replace(' ', '\u00A0')
}

@Composable
internal fun phoneClock() = Clock(DateFormat.is24HourFormat(LocalContext.current), LocalConfiguration.current.locales[0])

/** "5 minutes ago", or null for the last minute. */
internal fun timeAgo(then: Instant, now: Instant): String? {
    if (Duration.between(then, now) < Duration.ofMinutes(1)) return null
    return DateUtils.getRelativeTimeSpanString(then.toEpochMilli(), now.toEpochMilli(), DateUtils.MINUTE_IN_MILLIS).toString()
}

internal fun shortDate(context: Context, date: Instant): String =
    DateUtils.formatDateTime(context, date.toEpochMilli(), DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_ABBREV_MONTH)
