package com.littleheroes.widget

import com.littleheroes.core.contract.MealType
import com.littleheroes.core.data.Fridge
import com.littleheroes.core.data.KidToday
import com.littleheroes.core.data.QuestState
import com.littleheroes.core.data.QuestToday
import kotlinx.serialization.Serializable
import java.time.Instant

/** In the order of the widget. */
@Serializable
internal enum class ChoreState { Done, Waiting, ToDo }

@Serializable
internal data class ChoreNews(val title: String, val state: ChoreState)

/** [day] is a date, [time] is null for the whole day. */
@Serializable
internal data class EventNews(val title: String, val day: String, val time: String?, val isForEveryone: Boolean)

@Serializable
internal data class MealNews(val title: String, val day: String, val type: MealType, val isAtSchool: Boolean)

/** [now] is null when only today's [high] is known. */
@Serializable
internal data class WeatherNews(val now: Int?, val high: Int?, val label: String, val emoji: String)

/** What comes from the calendar and the family's plans. A part that can't be reached is null and stays away. */
@Serializable
internal data class PlansNews(
    val day: String,
    val events: List<EventNews>?,
    val meals: List<MealNews>?,
    val weather: WeatherNews?,
    val challenge: String,
    val challengeDetail: String,
)

/** What the fridge widget shows: only the kid who plays on this device. */
@Serializable
internal data class FridgeNews(val kidId: String, val kid: KidNews, val chores: List<ChoreNews>, val plans: PlansNews? = null)

internal fun KidToday.toFridge(seenAt: Instant, plans: PlansNews?) = FridgeNews(kid.id, toNews(seenAt), list.map { it.toNews() }.sortedBy { it.state }, plans)

private fun QuestToday.toNews() = ChoreNews(
    title,
    when (state) {
        QuestState.Done -> ChoreState.Done
        QuestState.Sending, QuestState.Waiting -> ChoreState.Waiting
        QuestState.ToDo, QuestState.TryAgain -> ChoreState.ToDo
    },
)

internal fun Fridge.toPlans() = PlansNews(
    day.toString(),
    events?.map { EventNews(it.title, it.day.toString(), it.time, it.isForEveryone) },
    meals?.flatMap { day ->
        day.meals.flatMap { meal ->
            val school = meal.school?.main?.filter { it.isNotBlank() }.orEmpty()
            listOfNotNull(
                school.takeIf { it.isNotEmpty() }?.let { MealNews(it.joinToString(), day.date.toString(), meal.type, isAtSchool = true) },
                meal.family.takeIf { it.isNotEmpty() }?.let { all -> MealNews(all.joinToString { it.title }, day.date.toString(), meal.type, isAtSchool = false) },
            )
        }
    },
    weather?.let { WeatherNews(it.now, it.today.high, it.today.label, it.today.emoji) },
    challenge.title, challenge.description,
)

/** The hour from which a meal is over. */
private val MealType.endsAt: Int
    get() = when (this) {
        MealType.Breakfast -> 10
        MealType.Lunch -> 14
        MealType.Dinner, MealType.Snack -> 20
    }

/** What is eaten next, soonest first. */
internal fun PlansNews.nextMeals(today: String, hour: Int): List<MealNews> =
    meals.orEmpty().filter { it.day > today || (it.day == today && hour < it.type.endsAt) }.sortedWith(compareBy({ it.day }, { it.type }))

internal fun PlansNews.nextEvents(today: String): List<EventNews> = events.orEmpty().filter { it.day >= today }
