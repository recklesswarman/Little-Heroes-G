package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.util.Locale

/** Which learning game helps a kid most now: `getRecommendedNextQuest` in src/services/adaptiveMasteryEngine.js. */
object LearningOrder {
    /** What a kid knows of one skill. [mastery] is 0 to 100. */
    data class Known(val mastery: Int = 0, val wasPracticed: Boolean = false, val isDue: Boolean = false)

    /** [focus] is the standard to work on next, for games that follow what school teaches. */
    data class Standing(val game: String, val mastery: Int, val isDue: Boolean, val focus: String?)

    /** [area] is the web's name for what a game trains: `math`, `reading` or `general`. */
    private class Game(val id: String, val area: String, val title: String, val isSchool: Boolean, val about: String, val questions: Map<LearningLevel, List<JsonObject>>)

    private val games: List<Game> by lazy {
        // The two old names of other games are left out, as on the web.
        WebData.load("learning_games").jsonArray.map { it.jsonObject }.filter { it.word("id") !in setOf("counting_castle", "shape_shifter") }.map { game ->
            val id = game.word("id")!!
            Game(
                id, areaOf("$id ${game.word("subject")}"), game.word("title")!!, game.word("gradeAligned") == "true",
                listOf("title", "realm", "subject", "desc").joinToString(" ") { game.word(it).orEmpty() },
                LearningLevel.entries.associateWith { level -> game.getValue("challengesByDifficulty").jsonObject.getValue(level.key).jsonArray.map { it.jsonObject } },
            )
        }
    }

    private val standards by lazy { WebData.load("learning_standards").jsonObject.mapValues { it.value.jsonPrimitive.content } }

    /** What a standard is about, in the web's words. */
    fun wordsFor(standard: String): String? = standards[standard]

    private fun areaOf(words: String) = when {
        Regex("math|number|geometry|shape|counting", RegexOption.IGNORE_CASE).containsMatchIn(words) -> "math"
        Regex("read|phonics|sight|word|letter", RegexOption.IGNORE_CASE).containsMatchIn(words) -> "reading"
        else -> "general"
    }

    /** The best one first. [levelOf] gets the area and [known] a standard, or `realm:` and the game's ID. */
    fun of(levelOf: (area: String) -> LearningLevel, known: (skill: String) -> Known, interests: List<String>): List<Standing> = games.map { game ->
        val level = levelOf(game.area)
        val skills = game.questions.getValue(level).mapNotNull { it.word("standard") }.distinct()
            .ifEmpty { if (game.isSchool) game.questions.values.flatten().mapNotNull { it.word("standard") }.distinct() else emptyList() }
            .ifEmpty { listOf("realm:${game.id}") }
        val all = skills.map(known)
        val mastery = Math.round(all.sumOf { it.mastery } / all.size.toDouble()).toInt()
        val isDue = all.any { it.isDue }
        val focus = skills.zip(all).minBy { (_, skill) -> skill.mastery - if (skill.isDue) 25 else 0 }.first
        Row(
            Standing(game.id, mastery, isDue, focus.takeIf { it in standards }),
            urgency = if (isDue) mastery - 40 else if (all.none { it.wasPracticed }) mastery + 5 else mastery,
            likes = likes(game.about + " " + game.questions.getValue(level).joinToString(" ") { it.said() }, interests),
            game,
        )
    }.sortedWith(
        compareBy<Row> { !it.standing.isDue }.thenBy { it.urgency }.thenByDescending { it.likes }.thenBy { !it.game.isSchool }
            // All pets' games start with the pet's own name, so the name doesn't change the order among them.
            .thenBy(String.CASE_INSENSITIVE_ORDER) { it.game.title.replace(Regex("""\{\{companion\w*\}\}"""), "Rex's") },
    ).map { it.standing }

    private class Row(val standing: Standing, val urgency: Int, val likes: Int, val game: Game)

    private val related by lazy {
        WebData.load("interest_words").jsonObject.mapValues { (_, words) -> words.jsonArray.map { it.jsonPrimitive.content } }
    }

    /** `scoreInterestAffinity` in src/services/offlinePersonalization.js. It only decides between equals. */
    private fun likes(text: String, interests: List<String>): Int {
        if (interests.isEmpty()) return 0
        return PictureBooks.interests(interests).count { interest ->
            val term = interest.lowercase(Locale.ROOT)
            val stem = if (term.length > 3) term.removeSuffix("s") else term
            (related[term] ?: related[stem] ?: listOf(term, stem)).filter { it.length >= 2 }
                .any { Regex("(^|[^a-z0-9])${Regex.escape(it)}([^a-z0-9]|$)", RegexOption.IGNORE_CASE).containsMatchIn(text) }
        }
    }

    private fun JsonObject.word(key: String) = this[key]?.jsonPrimitive?.contentOrNull

    private fun JsonObject.said() = (listOf("question", "sentence", "hint").mapNotNull { word(it) } + list("options") + list("topics")).joinToString(" ")

    private fun JsonObject.list(key: String) = this[key]?.jsonArray?.mapNotNull { it.jsonPrimitive.contentOrNull }.orEmpty()
}
