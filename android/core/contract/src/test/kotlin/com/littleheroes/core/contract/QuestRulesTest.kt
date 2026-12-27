package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Test

class QuestRulesTest {
    private fun JsonObject.word(key: String) = this[key]?.jsonPrimitive?.contentOrNull

    private fun JsonElement?.list(key: String): List<Any?>? = (this as? JsonObject)?.get(key)?.jsonArray
        ?.map { value -> value.jsonPrimitive.let { if (it.isString) it.content else it.doubleOrNull } }

    @Test
    fun focusHabitsMatchTheWeb() = assertMatchesWeb("focus") { fn, args ->
        if (fn == "resolveEffectiveFocusHabits") {
            JsonArray(FocusHabits.of(args[0].list("focusHabits"), args[1].list("focusAreas")).map(::JsonPrimitive))
        } else {
            val chore = args[0].jsonObject
            JsonPrimitive(FocusHabits.match(chore.word("id"), chore.word("title"), args[1].jsonArray.map { it.jsonPrimitive.content }))
        }
    }

    @Test
    fun schoolDaysMatchTheWeb() = assertMatchesWeb("school") { _, args ->
        val kid = args[1].jsonObject
        JsonPrimitive(SchoolDays.isSchoolDay(args[0].jsonPrimitive.content, kid["age"]?.jsonPrimitive?.doubleOrNull, kid.word("schoolGroup")))
    }
}
