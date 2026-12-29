package com.littleheroes.core.data

import com.littleheroes.core.contract.MealDay
import java.time.Instant
import java.time.LocalDate

/**
 * What the fridge widget shows for one kid next to their chores. Each part can be missing by itself.
 * Brothers' and sisters' events and meals are never in it.
 */
data class Fridge(
    /** Today, where the family lives. */
    val day: LocalDate,
    /** From today, soonest first, for a week. Null when there is no calendar or it was never reached. */
    val events: List<FridgeEvent>?,
    val weather: FridgeWeather?,
    /** Today and tomorrow, planned and at school. A day with nothing to eat is left out. Null when the plan isn't here yet. */
    val meals: List<MealDay>?,
    val challenge: FridgeChallenge,
    /** When the calendar and the weather last came. Null before that. */
    val updatedAt: Instant?,
)

data class FridgeEvent(
    val day: LocalDate,
    /** As the calendar says it, such as "4:30 PM". Null for the whole day. */
    val time: String?,
    val title: String,
    val emoji: String,
    /** For all the kids, not only this one. */
    val isForEveryone: Boolean,
    val isNoSchool: Boolean,
)

/** In degrees Fahrenheit, with the web's words. */
data class FridgeWeather(
    /** How warm it is outside. Null once that is a few hours old. */
    val now: Int?,
    val today: FridgeForecast,
    val tomorrow: FridgeForecast?,
)

data class FridgeForecast(val label: String, val emoji: String, val high: Int?, val low: Int?, val rainChance: Int)

/** This week's brushing challenge, the same for the whole family. */
data class FridgeChallenge(val title: String, val description: String)

interface FridgeRepository {
    /**
     * Null when this device is in no household, or the kid isn't in it. Never fails.
     *
     * Asks the server at most once an hour for each kid, however often this is called, and answers from
     * the copy on this device in between. Asking can take half a minute. With [mayAsk] false it only
     * looks at the copy. The copy is deleted on signing out.
     */
    suspend fun look(kidId: String, mayAsk: Boolean = true): Fridge?
}
