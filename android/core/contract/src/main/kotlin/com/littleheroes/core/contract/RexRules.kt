package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.float
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** [key] is the web's name in each of these. */
enum class RexVoice(val key: String) {
    Puck("Puck"), Aoede("Aoede"), Charon("Charon"), Fenrir("Fenrir"), Kore("Kore");

    /** The closest sound that a device can make by itself. */
    val sound: StoryVoice get() = RexRules.sounds.getValue(this)
}

enum class RexTone(val key: String) { Energetic("energetic"), Gentle("gentle"), Focused("focused") }

/** In the order of the approved sketch. */
enum class RexHabit(val key: String) {
    Brushing("brushing_teeth"), Reading("reading_homework"), Bedtime("bedtime_rest"),
    Toys("cleaning_toys"), Veggies("healthy_meals"), Water("drinking_water"),
}

enum class PhraseKind(val key: String) {
    Encourage("encouragement"), Playful("playful"), Hygiene("hygiene"), Habits("habits"), Kindness("kindness"), Calm("calm"),

    /** Only for phrases that came with the app. */
    Curiosity("curiosity"),
    Mine("custom"),
}

/** Something Rex says when a kid taps him. */
data class RexPhrase(val id: String, val text: String, val kind: PhraseKind)

/** What a parent can choose for Rex: src/data/parentSettingsSchema.js. The server allows the same. */
object RexRules {
    const val NO_LIMIT = 999
    const val MAX_PHRASES = 100
    const val MAX_PHRASE_LENGTH = 220

    private val schema by lazy { WebData.load("settings_schema").jsonArray.map { it.jsonObject }.associateBy { it.word("key") } }

    val bedtimes: List<Int> by lazy { numbers("bedtimeHour") }
    val chatLimits: List<Int> by lazy { numbers("maxDailyTurns") }
    val usualBedtime: Int by lazy { schema.getValue("bedtimeHour").getValue("default").jsonPrimitive.int }
    val usualChats: Int by lazy { schema.getValue("maxDailyTurns").getValue("default").jsonPrimitive.int }
    val usualHabits: Set<RexHabit> by lazy {
        val keys = schema.getValue("focusAreas").getValue("default").jsonArray.map { it.jsonPrimitive.content }
        RexHabit.entries.filter { it.key in keys }.toSet()
    }

    /** What the web starts with. */
    val startPhrases: List<RexPhrase> by lazy {
        WebData.load("rex_phrases").jsonArray.map { it.jsonObject }.map { RexPhrase(it.word("id"), it.word("text"), kindOf(it.word("category"))) }
    }

    internal val sounds: Map<RexVoice, StoryVoice> by lazy {
        val voices = WebData.load("rex_voices").jsonArray.map { it.jsonObject }.associateBy { it.word("id") }
        val rex = StoryVoices.pets.first().voice
        RexVoice.entries.associateWith { voice ->
            val sound = voices.getValue(voice.key).getValue("webSpeech")
            if (sound is JsonNull) rex else rex.copy(pitch = sound.jsonObject.getValue("pitch").jsonPrimitive.float, rate = sound.jsonObject.getValue("rate").jsonPrimitive.float)
        }
    }

    fun kindOf(category: String?): PhraseKind = PhraseKind.entries.find { it.key == category } ?: PhraseKind.Mine

    /** As the web saves it: one line, no longer than the most. Null when nothing is left. */
    fun tidyPhrase(text: String): String? = text.replace(Regex("\\s+"), " ").trim().take(MAX_PHRASE_LENGTH).ifEmpty { null }

    /** `{name}` is where the kid's name goes. */
    fun spoken(text: String, kid: String): String = text.replace(Regex("\\{name\\}", RegexOption.IGNORE_CASE)) { kid }

    private fun numbers(key: String) = schema.getValue(key).getValue("options").jsonArray.map { it.jsonObject.getValue("value").jsonPrimitive.int }
    private fun JsonObject.word(key: String) = getValue(key).jsonPrimitive.content
}
