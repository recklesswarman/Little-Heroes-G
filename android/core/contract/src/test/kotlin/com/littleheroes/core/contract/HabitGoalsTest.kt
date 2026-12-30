package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Test

class HabitGoalsTest {
    @Test
    fun daysInARowAreTheSameAsOnTheWeb() = assertMatchesWeb("habit_goals") { function, args ->
        when (function) {
            "goalHabitId" -> JsonPrimitive(HabitGoals.goalHabitId(args[0].jsonPrimitive.contentOrNull))
            "daysInARow" -> {
                val kid = args[0].takeUnless { it is JsonNull }?.jsonObject ?: JsonObject(emptyMap())
                JsonPrimitive(
                    HabitGoals.daysInARow(
                        days = kid["days"]?.jsonArray.orEmpty().map { it.jsonPrimitive.content }.toSet(),
                        waiting = kid["waiting"]?.jsonObject.orEmpty().values.map { it.jsonPrimitive.content }.toSet(),
                        carried = kid["carried"]?.jsonObject?.let { HabitGoals.Carried(it.getValue("count").jsonPrimitive.int, it.getValue("day").jsonPrimitive.content) },
                        isReached = "reachedAt" in kid,
                        targetDays = args[1].jsonPrimitive.int,
                        today = args[2].jsonPrimitive.content,
                    ),
                )
            }
            else -> error("No port of $function")
        }
    }
}
