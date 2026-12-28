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
        if (args[0] is JsonObject) {
            val look = args[0].jsonObject.mapValues { it.value.jsonPrimitive.content }
            val make = if (fn == "characterSheetPrompt") StoryLook::prompt else StoryLook::signature
            return@assertMatchesWeb JsonPrimitive(make(look.getValue("heroId"), look.getValue("heroLook"), look.getValue("petId"), look.getValue("petSpecies")))
        }
        val words = args.map { it.jsonPrimitive.content }
        if (fn == "characterSheetSeed") return@assertMatchesWeb JsonPrimitive(StoryLook.seed(words[0], words[1].toInt()))
        JsonPrimitive(
            when (fn) {
                "heroHairFor" -> StoryLook.heroHair(words[0])
                "petSkinFor" -> StoryLook.petSkin(words[0], words[1], words[2])
                else -> StoryLook.species(words[0])
            },
        )
    }

    @Test
    fun picturesAreJudgedLikeOnTheWeb() = assertMatchesWeb("picture_check") { fn, args ->
        val verdict = (args[0] as? JsonObject)?.fields()?.let {
            PictureVerdict(
                (it["characters"] as Long?)?.toInt(), it["standingFacingViewer"] == true, it["hasLettering"] == true, it["hasPinkOrPurple"] == true,
                it["petColour"] as String?, it["hasAnimal"] as Boolean?,
            )
        }
        val options = args[1] as? JsonObject
        val skin = (options?.get("petSkin") ?: args[1]).jsonPrimitive.content
        when (fn) {
            "shouldRedrawForPose" -> JsonPrimitive(PictureCheck.needsAnother(verdict, skin))
            "sheetRejected" -> JsonPrimitive(PictureCheck.isBadLook(verdict, skin))
            "petColourMismatch" -> JsonPrimitive(PictureCheck.wrongColor(verdict, skin).orEmpty())
            else -> JsonPrimitive(PictureCheck.correction(verdict, skin, options?.get("petNoun")?.jsonPrimitive?.content.orEmpty()))
        }
    }

    @Test
    fun anAvatarBringsItsOutfit() {
        assertEquals("in a green dragon-hood explorer outfit", StoryLook.outfitOf("assets/avatars/dragon-explorer.svg"))
        assertEquals("in a green dragon-hood explorer outfit", StoryLook.outfitOf("assets/avatars/dragon-explorer.webp"))
        assertEquals("", StoryLook.outfitOf("data:image/png;base64,AAAA"))
        assertEquals("", StoryLook.outfitOf(null))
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
