package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

class KidWordsTest {
    @Test
    fun `lets through what the web lets through`() = assertMatchesWeb("kid_words") { _, args ->
        val options = args[1].jsonObject
        val problem = KidWords.problem(
            args[0].jsonPrimitive.content, options["avoidTopics"]?.jsonArray.orEmpty().map { it.jsonPrimitive.content },
            isSpoken = options["allowShort"]?.jsonPrimitive?.content != "true",
        )
        problem?.let { JsonPrimitive(it.reason) } ?: JsonNull
    }

    @Test
    fun `stops the kid's words where the web stops them`() = assertMatchesWeb("kid_messages") { _, args ->
        val problem = KidWords.messageProblem(args[0].jsonPrimitive.content, args[1].jsonObject.getValue("avoidTopics").jsonArray.map { it.jsonPrimitive.content })
        JsonPrimitive(problem?.reason.orEmpty())
    }

    @Test
    fun `a long answer ends like on the web`() = assertMatchesWeb("long_answers") { _, args -> JsonPrimitive(KidWords.shortened(args[0].jsonPrimitive.content)) }

    @Test
    fun `names the word`() = assertEquals("Monster", KidWords.blockedWord("The Plaque Monster and his gun"))
}
