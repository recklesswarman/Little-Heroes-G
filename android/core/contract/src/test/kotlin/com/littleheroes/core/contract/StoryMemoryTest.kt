package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Test

class StoryMemoryTest {
    private fun JsonElement.plain(): Any? = when (this) {
        JsonNull -> null
        is JsonPrimitive -> if (isString) content else booleanOrNull ?: long
        is JsonArray -> map { it.plain() }
        is JsonObject -> mapValues { it.value.plain() }
    }

    private fun json(value: Any?): JsonElement = when (value) {
        null -> JsonNull
        is String -> JsonPrimitive(value)
        is Number -> JsonPrimitive(value)
        is List<*> -> JsonArray(value.map(::json))
        is Map<*, *> -> JsonObject(value.entries.associate { it.key.toString() to json(it.value) })
        else -> error("Not JSON: $value")
    }

    @Suppress("UNCHECKED_CAST")
    private fun JsonElement.fields() = plain() as Map<String, Any?>?

    @Test
    fun storiesAndFriendsAreRememberedLikeOnTheWeb() = assertMatchesWeb("story_memory") { fn, args ->
        json(
            when (fn) {
                "normalizeStoryMemory" -> StoryMemory.tidy(args[0].fields())
                "memoryForRequest" -> StoryMemory.forRequest(args[0].fields().orEmpty())
                else -> StoryMemory.with(args[0].fields(), args[1].fields()!!, args[2].jsonObject.getValue("now").jsonPrimitive.long)
            },
        )
    }

    @Test
    fun picturesKeepTheSameLook() = assertMatchesWeb("story_look") { fn, args ->
        val words = args.map { it.jsonPrimitive.content }
        JsonPrimitive(
            when (fn) {
                "heroHairFor" -> StoryLook.heroHair(words[0])
                "petSkinFor" -> StoryLook.petSkin(words[0], words[1], words[2])
                else -> StoryLook.species(words[0])
            },
        )
    }

    @Test
    fun aLessonRestsForThirtyDays() {
        val day = 24 * 60 * 60 * 1000L
        val now = 100 * day
        val winter = StoryLook.lessonsNow(emptyList(), "winter", now)
        assertEquals(15, winter.size)
        val heard = listOf("brave_dark" to now - 29 * day, "helping_friends" to now - 30 * day)
        assertEquals(winter.map { it.id } - "brave_dark", StoryLook.lessonsNow(heard, "winter", now).map { it.id })
        assertEquals(winter, StoryLook.lessonsNow(winter.map { it.id to now }, "winter", now))
        assertEquals(listOf("winter", "spring", "summer", "autumn", "winter"), listOf(2, 3, 8, 11, 12).map(StoryLook::season))
    }
}
