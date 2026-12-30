package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Test

class MapStopsTest {
    private fun JsonObject.word(key: String) = this[key]?.jsonPrimitive?.contentOrNull

    @Test
    fun stopsComeInTheWebsOrder() = assertMatchesWeb("map_order") { _, args ->
        val input = args[0].jsonObject
        val hero = input.getValue("hero").jsonObject
        fun chores(key: String) = input.getValue(key).jsonArray.map { it.jsonObject }.map { chore ->
            MapStops.Chore(
                chore.word("id")!!, chore.word("title").orEmpty(), chore.word("timeWindow").orEmpty(), chore["fromCalendar"] != null,
                isAssigned = chore["heroIds"] != null,
            )
        }
        val focus = hero["focusHabits"]?.jsonArray?.map { it.jsonPrimitive.content }
        val stops = MapStops.of(chores("taskForest") + chores("habitIslands"), hero.word("gameDifficulty") == "easy", FocusHabits.chosen(focus, null))
        JsonArray(stops.map { JsonArray(listOf(JsonPrimitive(it.id), JsonPrimitive(it.part.name.lowercase()), JsonPrimitive(it.isBedtimeStory))) })
    }
}
