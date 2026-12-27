package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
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

    private fun JsonElement?.numberOrZero() = (this as? JsonPrimitive)?.longOrNull ?: 0

    @Test
    fun storySettingsFollowTheWebsRules() = assertMatchesWeb("stories") { fn, args ->
        when (fn) {
            "cleanTopic" -> JsonPrimitive(args[0].textOrNull()?.let(StoryRules::cleanTopic).orEmpty())
            "checkParentIdea" -> StoryRules.tidyIdea(args[0].jsonPrimitive.content)?.let(::JsonPrimitive) ?: JsonNull
            "normalizeStoryProfile" -> {
                val saved = args[0] as? JsonObject
                val profile = StoryProfile.of(saved?.get("ageBand").textOrNull(), saved?.get("tone").textOrNull(), saved?.get("pronouns").textOrNull(), saved?.get("petPronouns").textOrNull())
                JsonObject(mapOf("ageBand" to profile.age.key, "tone" to profile.mood.key, "pronouns" to profile.kid.key, "petPronouns" to profile.pet.key).mapValues { JsonPrimitive(it.value) })
            }
            "normalizeSafetyLog" -> JsonArray(
                SafetyEvent.log(
                    (args[0] as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }.map {
                        SafetyEvent.Saved(it["t"].numberOrZero(), it["kind"].textOrNull(), it["heroId"].textOrNull(), it["reason"].textOrNull())
                    },
                ).map {
                    JsonObject(mapOf("t" to JsonPrimitive(it.at), "kind" to JsonPrimitive(it.kind.key), "heroId" to JsonPrimitive(it.heroId), "reason" to JsonPrimitive(it.reason)))
                },
            )
            else -> error("No Kotlin version of $fn")
        }
    }

    @Test
    fun storyFriendsFollowTheWebsRules() = assertMatchesWeb("story_friends") { _, args ->
        val saved = args[0] as? JsonObject
        val friends = (saved?.get("recurringCharacters") as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }.map {
            StoryRules.Friend(it["name"].textOrNull().orEmpty(), it["role"].textOrNull().orEmpty(), it["trait"].textOrNull().orEmpty(), it["count"].numberOrZero().toInt(), it["lastSeen"].numberOrZero())
        }
        val removed = (saved?.get("removedFriends") as? JsonObject).orEmpty().mapValues { it.value.numberOrZero() }
        JsonArray(
            StoryRules.friends(friends, removed, saved?.get("clearedAt").numberOrZero()).map {
                JsonObject(
                    mapOf(
                        "name" to JsonPrimitive(it.name), "role" to JsonPrimitive(it.role), "trait" to JsonPrimitive(it.trait),
                        "count" to JsonPrimitive(it.count), "lastSeen" to JsonPrimitive(it.lastSeen),
                    ),
                )
            },
        )
    }
}
