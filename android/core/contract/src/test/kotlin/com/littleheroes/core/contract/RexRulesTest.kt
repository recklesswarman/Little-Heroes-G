package com.littleheroes.core.contract

import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RexRulesTest {
    private fun webOptions(key: String) = WebData.load("settings_schema").jsonArray.map { it.jsonObject }
        .single { it.getValue("key").jsonPrimitive.content == key }.getValue("options").jsonArray
        .map { it.jsonObject.getValue("value").jsonPrimitive.content }

    @Test
    fun `every choice is one of the web's, and none is missing`() {
        assertEquals(webOptions("rexVoice"), RexVoice.entries.map { it.key })
        assertEquals(webOptions("tone"), RexTone.entries.map { it.key })
        assertEquals(webOptions("focusAreas").toSet(), RexHabit.entries.map { it.key }.toSet())
        assertEquals(listOf(19, 20, 21, 22), RexRules.bedtimes)
        assertEquals(listOf(10, 20, 30, RexRules.NO_LIMIT), RexRules.chatLimits)
        assertEquals(20, RexRules.usualBedtime)
        assertEquals(setOf(RexHabit.Brushing, RexHabit.Toys), RexRules.usualHabits)
    }

    @Test
    fun `each voice sounds different`() {
        assertEquals(StoryVoices.pets.first().voice, RexVoice.Puck.sound)
        assertEquals(RexVoice.entries.size, RexVoice.entries.map { it.sound }.toSet().size)
    }

    @Test
    fun `phrases are tidied as on the web`() {
        assertEquals(32, RexRules.startPhrases.size)
        assertTrue(RexRules.startPhrases.none { it.kind == PhraseKind.Mine })
        assertEquals("Good job, {name}!", RexRules.tidyPhrase("  Good \n  job, {name}! "))
        assertNull(RexRules.tidyPhrase(" \n "))
        assertEquals(RexRules.MAX_PHRASE_LENGTH, RexRules.tidyPhrase("a".repeat(500))?.length)
        assertEquals("Hi $1 Jo, hi $1 Jo", RexRules.spoken("Hi {name}, hi {NAME}", "$1 Jo"))
        assertEquals(PhraseKind.Mine, RexRules.kindOf("made up"))
    }
}
