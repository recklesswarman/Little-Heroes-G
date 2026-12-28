package com.littleheroes.feature.learning.quiz

import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.contract.WebData
import com.littleheroes.core.data.SkillArea
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.util.Locale

/** One question. Texts may still have the pet's places in them, see [Question.forPet]. */
data class Question(
    val text: String,
    val answers: List<String>,
    val right: Int,
    val hint: String,
    /** The Common Core standard it trains, if it has one. */
    val standard: String? = null,
    /** To read out loud, in the Read-Along. */
    val sentence: String? = null,
    val picture: MathPicture? = null,
) {
    /** Everything a kid would see, for a parent's blocked topics. */
    internal val words get() = (listOfNotNull(text, sentence, hint) + answers).joinToString(" ").lowercase(Locale.US)

    fun forPet(name: String) = copy(text = text.withPet(name), answers = answers.map { it.withPet(name) }, hint = hint.withPet(name), sentence = sentence?.withPet(name))
}

/** The web writes the pet as `{{companion}}` (src/services/offlinePersonalization.js). */
internal fun String.withPet(name: String): String = replace("{{companionPossessive}}", if (name.endsWith("s", ignoreCase = true)) "$name'" else "$name's")
    .replace("{{companionEmoji}}", "🐾").replace("{{companionFull}}", name).replace("{{companion}}", name)

/** What shared/mathVisuals.js draws beside a question. */
sealed interface MathPicture {
    data class TenFrame(val first: Int, val second: Int, val takesAway: Boolean, val countsOnly: Boolean) : MathPicture
    data class NumberLine(val from: Int, val to: Int, val start: Int, val jump: Int, val hidesEnd: Boolean) : MathPicture
    data class Blocks(val tens: Int, val ones: Int) : MathPicture
}

/** One learning game of the web (src/data/learningGamesData.js). */
class LearningGame internal constructor(
    val id: String,
    private val title: String,
    val subject: String,
    val readsAloud: Boolean,
    private val questions: Map<LearningLevel, List<Question>>,
) {
    /** As in getDomainForGame of the web's adaptiveMasteryEngine.js. */
    val area: SkillArea = "$id $subject".lowercase(Locale.US).let { words ->
        when {
            listOf("math", "number", "geometry", "shape", "counting").any { it in words } -> SkillArea.Math
            listOf("read", "phonics", "sight", "word", "letter").any { it in words } -> SkillArea.Reading
            else -> SkillArea.Other
        }
    }

    fun titleFor(pet: String) = title.withPet(pet)
    fun skillOf(question: Question) = question.standard ?: "realm:$id"

    /** Never empty, whatever a parent blocked. */
    fun questionsFor(level: LearningLevel, blockedTopics: List<String>, pet: String): List<Question> =
        QuizSafety.allowed(questions.getValue(level), blockedTopics, pet) { QuizSafety.neutral(if (readsAloud) null else area, level) }

    companion object {
        val all: List<LearningGame> by lazy {
            WebData.load("learning_games").jsonArray.map { it.jsonObject }.map { game ->
                LearningGame(
                    game.text("id")!!, game.text("title")!!, game.text("subject").orEmpty(), readsAloud = game.text("mode") == "read-along",
                    game.getValue("challengesByDifficulty").jsonObject.byLevel(),
                )
            }
        }

        fun of(id: String?): LearningGame? = all.find { it.id == id }
    }
}

/** What blocked topics cover, and the questions that are left when a parent blocks nearly everything. */
internal object QuizSafety {
    private val data by lazy { WebData.load("quiz_safety").jsonObject }

    /** Without what a parent blocked. When nothing is left, [neutral] questions are, so it is never empty. */
    fun allowed(questions: List<Question>, blockedTopics: List<String>, pet: String, neutral: () -> List<Question>): List<Question> {
        val all = questions.map { it.forPet(pet) }
        val blocked = blockedTopics.flatMap(::covers).toSet()
        if (blocked.isEmpty()) return all
        fun List<Question>.allowed() = filter { question -> blocked.none { it in question.words } }
        return all.allowed().ifEmpty { neutral().map { it.forPet(pet) }.let { rest -> rest.allowed().ifEmpty { rest } } }
    }

    fun covers(topic: String): List<String> {
        val known = data.getValue("covers").jsonObject[topic]?.jsonArray?.map { it.jsonPrimitive.content }
        val stems = listOfNotNull(topic, topic.dropLast(2).takeIf { topic.length > 3 && topic.endsWith("es") }, topic.dropLast(1).takeIf { topic.length > 3 && topic.endsWith("s") })
        return (stems + known.orEmpty()).filter { it.length > 1 }
    }

    /** [area] is null for the Read-Along. */
    fun neutral(area: SkillArea?, level: LearningLevel): List<Question> {
        val set = when (area) {
            null -> data.getValue("neutralReadAlong").jsonObject
            SkillArea.Math -> data.getValue("neutral").jsonObject.getValue("math").jsonObject
            SkillArea.Reading -> data.getValue("neutral").jsonObject.getValue("reading").jsonObject
            SkillArea.Other -> data.getValue("neutral").jsonObject.getValue("general").jsonObject
        }
        return set.byLevel().getValue(level)
    }
}

internal fun JsonObject.byLevel(): Map<LearningLevel, List<Question>> =
    LearningLevel.entries.associateWith { level -> getValue(level.key).jsonArray.map { it.jsonObject.toQuestion() } }

private fun JsonObject.text(key: String): String? = this[key]?.jsonPrimitive?.contentOrNull

private fun JsonObject.toQuestion() = Question(
    text = text("question")!!, answers = (this["options"] as? JsonArray).orEmpty().map { it.jsonPrimitive.content },
    right = getValue("answer").jsonPrimitive.int, hint = text("hint").orEmpty(), standard = text("standard"), sentence = text("sentence"),
    picture = this["visual"]?.toPicture(),
)

private fun JsonElement.toPicture(): MathPicture {
    val visual = jsonObject
    fun number(key: String, orElse: Int = 0) = visual[key]?.jsonPrimitive?.int ?: orElse
    return when (val kind = visual.text("kind")) {
        "ten-frame" -> MathPicture.TenFrame(number("a"), number("b"), takesAway = visual.text("op") == "sub", countsOnly = visual.text("op") in listOf("count", "make10"))
        "number-line" -> MathPicture.NumberLine(number("from"), number("to", 20), number("start"), number("jump"), visual["hideEnd"]?.jsonPrimitive?.content == "true")
        "base-ten" -> MathPicture.Blocks(number("tens"), number("ones"))
        else -> error("The web has a new kind of picture: $kind")
    }
}
