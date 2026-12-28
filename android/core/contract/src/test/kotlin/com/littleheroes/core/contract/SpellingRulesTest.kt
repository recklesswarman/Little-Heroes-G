package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SpellingRulesTest {
    private fun words(list: List<String>) = JsonArray(list.map(::JsonPrimitive))

    @Test
    fun `words and hints are read as on the web`() = assertMatchesWeb("spelling") { fn, args ->
        val text = args.single().jsonPrimitive.content
        when (fn) {
            "cleanSpellingWord" -> SpellingRules.cleanWord(text)?.let(::JsonPrimitive) ?: JsonNull
            "cleanSpellingHint" -> SpellingRules.cleanHint(text)?.let(::JsonPrimitive) ?: JsonNull
            "spellingKey" -> JsonPrimitive(SpellingRules.key(text))
            "parseSpellingWords" -> SpellingRules.find(text).let { found ->
                buildJsonObject {
                    put("words", words(found.words))
                    put("refused", words(found.refused))
                }
            }
            else -> error("No Kotlin for $fn")
        }
    }

    @Test
    fun `limits and games are the web's`() {
        val web = WebData.load("spelling_rules").jsonObject
        fun limit(name: String) = web.getValue(name).jsonPrimitive.int
        assertEquals(limit("wordLength"), SpellingRules.MAX_WORD_LENGTH)
        assertEquals(limit("hintLength"), SpellingRules.MAX_HINT_LENGTH)
        assertEquals(limit("weekWords"), SpellingRules.MAX_WEEK_WORDS)
        assertEquals(limit("pastWeeks"), SpellingRules.MAX_PAST_WEEKS)
        assertEquals(limit("tests"), SpellingRules.MAX_TESTS)
        val round = web.getValue("roundWords").jsonObject.mapValues { it.value.jsonPrimitive.int }
        assertEquals(round, mapOf("min" to SpellingRules.roundWords.first, "max" to SpellingRules.roundWords.last, "default" to SpellingRules.USUAL_ROUND_WORDS))
        assertEquals(web.getValue("games").jsonObject.mapValues { it.value.jsonPrimitive.boolean }, SpellingGame.entries.associate { it.key to it.startsOn })
    }

    @Test
    fun `a word is taken out of the text`() {
        assertEquals("because, two words, they", SpellingRules.without("because\n2) Friend,friend; two words\n they", "friend"))
        assertEquals("", SpellingRules.without("friend,", "friend"))
    }

    @Test
    fun `capitals and curly apostrophes are no mistakes`() {
        assertTrue(SpellingRules.isRight(" Don\u2019t ", "don't"))
        assertFalse(SpellingRules.isRight("dont", "don't"))
        assertFalse(SpellingRules.isRight("", "don't"))
    }
}
