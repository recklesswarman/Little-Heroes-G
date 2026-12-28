package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Test

class LearningOrderTest {
    /** Each case is a level, the kid's skills as the web saves them, and what they like. */
    @Test
    fun gamesComeInTheWebsOrder() = assertMatchesWeb("learning_order") { _, args ->
        val level = LearningLevel.entries.single { it.key == args[0].jsonPrimitive.content }
        val skills = args[1].jsonObject
        val now = 1_000
        fun known(skill: String): LearningOrder.Known {
            val saved = skills[skill]?.jsonObject ?: return LearningOrder.Known()
            fun number(key: String) = saved[key]?.jsonPrimitive?.int ?: 0
            return LearningOrder.Known(
                number("m"), wasPracticed = number("a") > 0 || number("lp") > 0,
                isDue = number("nr") in 1..now || (number("a") > 0 && number("m") < 65),
            )
        }
        val order = LearningOrder.of({ level }, ::known, args[2].jsonArray.map { it.jsonPrimitive.content })
        JsonArray(order.map { JsonArray(listOf(JsonPrimitive(it.game), JsonPrimitive(it.mastery), JsonPrimitive(it.isDue), JsonPrimitive(it.focus))) })
    }
}
