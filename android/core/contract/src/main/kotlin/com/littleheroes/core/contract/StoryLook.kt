package com.littleheroes.core.contract

import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** What a story is about. [season] is null for lessons that fit the whole year. */
data class StoryLesson(val id: String, val season: String?)

/** Choices that every story makes the same way on every device: shared/storyEngine/characterSheet.js and getAvailableBedtimeMorals in src/state/store.js. */
object StoryLook {
    private val looks by lazy { WebData.load("story_looks").jsonObject }
    private fun list(name: String) = looks.getValue(name).jsonArray.map { it.jsonPrimitive.content }

    /** The web's hashString. */
    private fun hash(text: String): UInt = text.codePoints().toArray().fold(2166136261u) { sum, code -> (sum xor code.toUInt()) * 16777619u }

    private fun List<String>.pick(text: String) = this[(hash(text) % size.toUInt()).toInt()]

    /** The kid's hair in every story picture. */
    fun heroHair(kidId: String): String = list("hair").pick("hair|${kidId.ifEmpty { "hero" }}")

    /** The pet's color in every story picture. A lion or a bear keeps a color a kid knows it by. */
    fun petSkin(kidId: String, petId: String, species: String): String {
        val skins = when {
            Regex("\\blions?\\b", RegexOption.IGNORE_CASE).containsMatchIn(species) -> "lion"
            Regex("\\bbears?\\b", RegexOption.IGNORE_CASE).containsMatchIn(species) -> "bear"
            else -> "pet"
        }
        return list(skins).pick("skin|${kidId.ifEmpty { "hero" }}|${petId.ifEmpty { "pet" }}")
    }

    private fun plain(text: String, max: Int) = text.replace(Regex("[^A-Za-z0-9 '-]"), " ").replace(Regex("\\s+"), " ").trim().take(max)

    private fun isNatural(species: String) = Regex("\\b(?:lions?|bears?)\\b", RegexOption.IGNORE_CASE).containsMatchIn(species)

    /** What the picture of the kid and the pet shows. When it changes, a new one is painted. [outfit] is a phrase for the kid's avatar. */
    fun signature(kidId: String, outfit: String, petId: String, species: String): String = listOfNotNull(
        "v1", plain(kidId, 60), plain(outfit, 60), plain(petId, 30), plain(species, 30), petSkin(kidId, petId, species).takeIf { isNatural(species) },
    ).joinToString("|").lowercase()

    /** The same picture on every device. Each [attempt] gives another one. */
    fun seed(signature: String, attempt: Int): Long = (hash("$signature|$attempt") % 2147483646u).toLong() + 1

    /** Only looks, never a name or a photo. */
    fun prompt(kidId: String, outfit: String, petId: String, species: String): String {
        val wearing = outfits[outfit] ?: outfit.takeIf { it.isNotEmpty() }?.let { plain(it, 80) } ?: outfits.getValue("")
        val pet = plain(species, 30).lowercase().ifEmpty { "baby dinosaur" }
        return listOf(
            "Character reference sheet for a children's bedtime storybook, soft 3D clay toy art style like a gentle animated film.",
            "On the left, a cheerful young child with ${heroHair(kidId)}, round rosy cheeks and a big happy smile, $wearing, standing and facing the viewer, full body, head to toe.",
            "On the right, their best friend, a cute small $pet with ${petSkin(kidId, petId, species)} skin and a soft cream belly, big kind eyes, standing and facing the viewer, full body.",
            "Both are fully visible, side by side, evenly lit, plain warm cream background, no scenery, no text, no letters.",
            "Calm cozy colours: blues, greens, warm yellows and creams, no pink or purple.",
        ).joinToString(" ")
    }

    private val avatars by lazy { WebData.load("story_avatars").jsonObject.mapValues { it.value.jsonPrimitive.content } }

    /** What the kid's avatar wears. Empty, which means pajamas, for a picture of their own. */
    fun outfitOf(avatarUrl: String?): String = avatars[avatarUrl].orEmpty()

    private val outfits by lazy { WebData.load("story_outfits").jsonObject.mapValues { it.value.jsonPrimitive.content } }

    /** "Rex the T-Rex" is a T-Rex. */
    fun species(petName: String): String = Regex("\\bthe\\s+(.+)$", RegexOption.IGNORE_CASE).find(petName)?.groupValues?.get(1)?.trim().orEmpty()

    val lessons: List<StoryLesson> by lazy {
        WebData.load("story_lessons").jsonArray.map { it.jsonObject }.map { StoryLesson(it.getValue("id").jsonPrimitive.content, it["season"]?.jsonPrimitive?.content) }
    }

    /** [month] is 1 to 12. */
    fun season(month: Int): String = when (month) {
        in 3..5 -> "spring"
        in 6..8 -> "summer"
        in 9..11 -> "autumn"
        else -> "winter"
    }

    /** A lesson rests for 30 days after a story. When all of them rest, all are back. [heard] has the ID and time of each. */
    fun lessonsNow(heard: List<Pair<String, Long>>, season: String, now: Long): List<StoryLesson> {
        val fitting = lessons.filter { it.season == null || it.season == season }
        val resting = heard.filter { (_, at) -> now - at < REST_MS }.map { it.first }.toSet()
        return fitting.filter { it.id !in resting }.ifEmpty { fitting }
    }

    private const val REST_MS = 30 * 24 * 60 * 60 * 1000L
}
