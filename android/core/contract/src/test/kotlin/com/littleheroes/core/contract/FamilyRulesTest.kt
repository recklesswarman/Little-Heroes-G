package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

class FamilyRulesTest {
    private fun JsonElement?.textOrNull() = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

    @Test
    fun songsFollowTheWebsRules() = assertMatchesWeb("songs") { fn, args ->
        when (fn) {
            "parseYouTubeVideoId" -> BrushingSongs.videoIdIn(args[0].jsonPrimitive.content)?.let(::JsonPrimitive) ?: JsonNull
            "resolveBattleVideos" -> {
                val saved = (args[0] as? JsonArray)?.map { (it as? JsonObject)?.get("id").textOrNull() to (it as? JsonObject)?.get("title").textOrNull() }
                JsonArray(BrushingSongs.resolve(saved).map { JsonObject(mapOf("id" to JsonPrimitive(it.id), "title" to JsonPrimitive(it.title))) })
            }
            else -> error("No Kotlin version of $fn")
        }
    }

    @Test
    fun aKidsLevelIsTheOneTheWebWorksOut() = assertMatchesWeb("levels") { _, args ->
        val hero = args[0].jsonObject
        JsonPrimitive(
            LearningLevel.of(
                hero["gameDifficulty"]?.jsonPrimitive?.contentOrNull,
                hero["readingLevel"]?.jsonPrimitive?.contentOrNull,
                hero["storyProfile"]?.jsonObject?.get("ageBand")?.jsonPrimitive?.contentOrNull,
            ).key,
        )
    }

    @Test
    fun theStarterSongsComeFromTheWeb() = assertEquals(3, BrushingSongs.starters.size)
}
