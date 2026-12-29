package com.littleheroes.core.testing

import com.littleheroes.core.contract.DayMeal
import com.littleheroes.core.contract.Meal
import com.littleheroes.core.contract.MealDay
import com.littleheroes.core.contract.MealType
import com.littleheroes.core.contract.SchoolMeal
import com.littleheroes.core.data.Fridge
import com.littleheroes.core.data.FridgeChallenge
import com.littleheroes.core.data.FridgeEvent
import com.littleheroes.core.data.FridgeForecast
import com.littleheroes.core.data.FridgeRepository
import com.littleheroes.core.data.FridgeWeather
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/** The same day for both kids. Change [fridge] to leave parts out, or set it to null for a device in no household. */
class FakeFridge internal constructor(now: Instant, private val record: (String) -> Unit) : FridgeRepository {
    private val today: LocalDate = now.atZone(ZoneOffset.UTC).toLocalDate()

    var fridge: Fridge? = Fridge(
        day = today,
        events = listOf(
            FridgeEvent(today, "4:30 PM", "Swim lesson", "🏊", isForEveryone = false, isNoSchool = false),
            FridgeEvent(today.plusDays(1), null, "Family game night", "📅", isForEveryone = true, isNoSchool = false),
        ),
        weather = FridgeWeather(38, FridgeForecast("Partly cloudy", "⛅", 41, 29, 10), FridgeForecast("Snow", "❄️", 31, 22, 70)),
        meals = listOf(
            MealDay(
                today, isNoSchool = false,
                meals = listOf(
                    DayMeal(MealType.Lunch, SchoolMeal(listOf("Pizza"), emptyList()), emptyList()),
                    DayMeal(MealType.Dinner, null, listOf(Meal("f1", today, MealType.Dinner, "Tacos", emoji = "🌮"))),
                ),
            ),
        ),
        challenge = FridgeChallenge("Sour Acid Storm", "Beat 3 villains and block the sour drops."),
        updatedAt = now,
    )

    override suspend fun look(kidId: String, mayAsk: Boolean): Fridge? {
        record("lookAtFridge $kidId")
        return fridge
    }
}
