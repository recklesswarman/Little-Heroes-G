package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

class KidWordsTest {
    private val reasons = mapOf(
        KidWords.Problem.Empty to "empty", KidWords.Problem.Blocked to "blocked-term", KidWords.Problem.Topic to "avoid-topic",
        KidWords.Problem.Link to "link", KidWords.Problem.Instruction to "instruction-text", KidWords.Problem.Unfinished to "too-short",
    )

    @Test
    fun `lets through what the web lets through`() = assertMatchesWeb("kid_words") { _, args ->
        val options = args[1].jsonObject
        val problem = KidWords.problem(
            args[0].jsonPrimitive.content, options["avoidTopics"]?.jsonArray.orEmpty().map { it.jsonPrimitive.content },
            isSpoken = options["allowShort"]?.jsonPrimitive?.content != "true",
        )
        problem?.let { JsonPrimitive(reasons.getValue(it)) } ?: JsonNull
    }

    @Test
    fun `names the word`() = assertEquals("Monster", KidWords.blockedWord("The Plaque Monster and his gun"))
}
