package com.littleheroes.core.contract

import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.util.Locale

/**
 * What a kid's stories were about and the friends they met in them, so a new story is different.
 * Follows shared/storyEngine/memory.js, on the saved `storyMemory` as it is. The tests compare both.
 */
object StoryMemory {
    private const val MAX_STORIES = 30
    private const val MAX_FRIENDS_SENT = 3
    private const val MAX_REMOVED = 40
    private val plotParts = listOf("setting", "conflict", "helper", "twist", "resolution", "centralObject", "arc")
    private val types by lazy { WebData.load("story_plot_types").jsonObject.mapValues { (_, list) -> list.jsonArray.map { it.jsonPrimitive.content }.toSet() } }

    private fun Any?.map(): Map<*, *>? = this as? Map<*, *>
    private fun Any?.list(): List<*> = (this as? List<*>).orEmpty()
    private fun Any?.number(): Long = (this as? Number)?.toLong() ?: 0
    private fun Any?.words(max: Int): String = with(StoryRules) { this@words?.toString().orEmpty().squash(max) }
    private fun Any?.oneOf(kind: String): String = (this as? String)?.takeIf { it in types.getValue(kind) }.orEmpty()

    private fun tidyStory(raw: Any?): Map<String, Any?>? {
        val saved = raw.map() ?: return null
        val id = saved["id"].words(60).ifEmpty { return null }
        return mapOf(
            "id" to id,
            "t" to saved["t"].number(),
            "title" to saved["title"].words(60),
            "archetypeId" to saved["archetypeId"].words(60),
            "pt" to saved["pt"].oneOf("problems"),
            "tt" to saved["tt"].oneOf("twists"),
            "moralId" to saved["moralId"].words(40),
            "realmId" to saved["realmId"].words(40),
            "fp" to plotParts.associateWith { saved["fp"].map()?.get(it).words(40) },
            "characters" to saved["characters"].list().map { it.words(24) }.filter { it.isNotEmpty() }.take(5),
        )
    }

    private fun toFriend(raw: Any?): StoryRules.Friend? {
        val saved = raw.map() ?: return null
        return StoryRules.Friend(
            saved["name"].words(24), saved["role"].words(24), saved["trait"].words(24),
            saved["count"].number().coerceIn(1, Int.MAX_VALUE.toLong()).toInt(), saved["lastSeen"].number(),
        )
    }

    private fun StoryRules.Friend.saved() = mapOf("name" to name, "role" to role, "trait" to trait, "count" to count.toLong(), "lastSeen" to lastSeen)

    fun friends(memory: Map<String, Any?>): List<StoryRules.Friend> = tidy(memory)["recurringCharacters"].list().mapNotNull(::toFriend)

    /** Any saved memory in a valid shape. What a parent removed stays removed. */
    fun tidy(raw: Map<String, Any?>?): Map<String, Any?> {
        val clearedAt = raw?.get("clearedAt").number().coerceAtLeast(0)
        val removed = raw?.get("removedFriends").map().orEmpty()
            .map { (name, at) -> name.words(24).lowercase(Locale.ROOT) to at.number() }
            .filter { (name, at) -> name.isNotEmpty() && at > clearedAt }.toMap()
        val stories = raw?.get("ledger").list().mapNotNull(::tidyStory).filter { clearedAt == 0L || it["t"].number() > clearedAt }
            .groupBy { it["id"] }.values.map { same -> same.reduce { have, next -> if (next["t"].number() >= have["t"].number()) next else have } }
            .sortedByDescending { it["t"].number() }.take(MAX_STORIES)
        val friends = StoryRules.friends(raw?.get("recurringCharacters").list().mapNotNull(::toFriend), removed, clearedAt)
        return buildMap {
            put("ledger", stories)
            put("recurringCharacters", friends.map { it.saved() })
            if (clearedAt > 0) put("clearedAt", clearedAt)
            if (removed.isNotEmpty()) put("removedFriends", removed.entries.sortedByDescending { it.value }.take(MAX_REMOVED).associate { it.key to it.value })
        }
    }

    /** What a new story starts from: earlier plots, and the friends the kid knows best. */
    fun forRequest(memory: Map<String, Any?>): Map<String, Any?> {
        val now = tidy(memory)
        return mapOf(
            "ledgerDigest" to now["ledger"],
            "recurringCharacters" to now["recurringCharacters"].list().take(MAX_FRIENDS_SENT).map { friend -> friend.map().orEmpty().filterKeys { it == "name" || it == "role" || it == "trait" } },
        )
    }

    /** [story] is the saved story with its `storyBible`. Adding the same one again counts nobody twice. */
    fun with(memory: Map<String, Any?>?, story: Map<String, Any?>, now: Long): Map<String, Any?> {
        val before = tidy(memory)
        val id = story["id"].words(60).ifEmpty { "story_$now" }
        val stories = before["ledger"].list().map { it.map()!! }
        val known = stories.find { it["id"] == id }
        val bible = story["storyBible"].map()
        val plot = bible?.get("plotDNA").map()
        val at = known?.get("t").number().takeIf { known != null } ?: now
        val entry = if (plot != null) {
            tidyStory(
                mapOf(
                    "id" to id, "t" to at, "title" to story["title"].orElse(bible?.get("title")), "archetypeId" to bible?.get("archetypeId"),
                    "pt" to plot["problemType"], "tt" to plot["twistType"], "moralId" to story["moralId"], "realmId" to story["realmId"], "fp" to plot,
                    "characters" to bible?.get("characters").list().map { it.map()?.get("name") },
                ),
            )
        } else {
            tidyStory(mapOf("id" to id, "t" to at, "title" to story["title"].orElse("Bedtime Story"), "moralId" to story["moralId"], "realmId" to story["realmId"]))
        }
        val friends = before["recurringCharacters"].list().mapNotNull(::toFriend).toMutableList()
        if (known == null) {
            // The first character is the kid.
            bible?.get("characters").list().drop(1).mapNotNull { it.map() }
                .filter { it["role"] != "hero" && !it.isPet(story["petName"]) }
                .mapNotNull { met ->
                    toFriend(mapOf("name" to met["name"], "role" to met["role"], "trait" to met["traits"].list().firstOrNull(), "count" to 1, "lastSeen" to now)).takeIf { it!!.name.isNotEmpty() }
                }
                .forEach { met ->
                    val at0 = friends.indexOfFirst { it.name.equals(met.name, ignoreCase = true) }
                    if (at0 < 0) {
                        friends += met
                    } else {
                        val old = friends[at0]
                        friends[at0] = old.copy(role = met.role.ifEmpty { old.role }, trait = met.trait.ifEmpty { old.trait }, count = old.count + 1, lastSeen = now)
                    }
                }
        }
        return tidy(before + mapOf("ledger" to listOf(entry) + stories.filter { it["id"] != id }, "recurringCharacters" to friends.map { it.saved() }))
    }

    private fun Any?.orElse(other: Any?): Any? = if ((this as? String).isNullOrEmpty()) other else this

    private fun Map<*, *>.isPet(petName: Any?): Boolean {
        if (this["role"] == "companion") return true
        val name = this["name"].words(40).lowercase(Locale.ROOT)
        val pet = petName.words(60).lowercase(Locale.ROOT)
        return name.isNotEmpty() && pet.isNotEmpty() && (pet == name || pet.startsWith("$name "))
    }
}
