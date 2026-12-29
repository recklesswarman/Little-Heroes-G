package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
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
    fun `rex message checks, safe lines, and length cutting match the web`() = assertMatchesWeb("kid_words_rex") { fn, args ->
        when (fn) {
            "guardChildMessage" -> {
                val options = args[1].jsonObject
                val problem = KidWords.outgoingProblem(
                    args[0].jsonPrimitive.content,
                    options["avoidTopics"]?.jsonArray.orEmpty().map { it.jsonPrimitive.content },
                )
                buildJsonObject {
                    put("ok", problem == null)
                    put("reason", problem?.let { reasons.getValue(it) } ?: "")
                }
            }
            "safeCompanionLine" -> {
                val opts = args[0].jsonObject
                JsonPrimitive(
                    KidWords.safeLine(
                        petName = opts["petName"]?.jsonPrimitive?.content.orEmpty(),
                        childName = opts["childName"]?.jsonPrimitive?.content.orEmpty(),
                        seed = opts["seed"]?.jsonPrimitive?.int ?: 0,
                    ),
                )
            }
            "guardCompanionReply" -> {
                val options = args[1].jsonObject
                val reply = KidWords.reply(
                    args[0].jsonPrimitive.content,
                    options["avoidTopics"]?.jsonArray.orEmpty().map { it.jsonPrimitive.content },
                )
                reply?.let(::JsonPrimitive) ?: JsonNull
            }
            else -> error("Unexpected function $fn")
        }
    }

    @Test
    fun `cleanTopics deduplicates and caps`() {
        val topics = KidWords.cleanTopics(listOf(" Spiders ", "x", "Dragons"), listOf("spiders", "Bugs"))
        assertEquals(listOf("spiders", "dragons", "bugs"), topics)
    }

    @Test
    fun `names the word`() = assertEquals("Monster", KidWords.blockedWord("The Plaque Monster and his gun"))
}
