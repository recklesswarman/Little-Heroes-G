package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.float

/** How a pet sounds. */
data class StoryVoice(
    /** The voice the family Pi records with. */
    val recorded: String,
    /** For the device's own voice, when there is no recording. */
    val pitch: Float,
    val rate: Float,
)

/** The pets that can read a bedtime story, from the web's own lists. */
object StoryVoices {
    /** [kind] is the web's archetype, such as "aquatic". [picture] is a file of the web app. */
    data class Pet(val id: String, val name: String, val kind: String, val picture: String, val voice: StoryVoice)

    private val data by lazy { WebData.load("story_voices").jsonObject }

    val pets: List<Pet> by lazy {
        data.getValue("pets").jsonArray.map { it.jsonObject }.map { pet ->
            Pet(pet.text("id"), pet.text("name"), pet.text("kind"), pet.text("picture"), pet.voice())
        }
    }

    /** For a pet made in the Parent Studio, which sounds like its kind. */
    fun ofKind(kind: String?): StoryVoice =
        (data.getValue("byKind").jsonObject[kind?.trim()?.lowercase()] ?: data.getValue("otherKinds")).jsonObject.voice()

    private fun JsonObject.text(key: String) = getValue(key).jsonPrimitive.content
    private fun JsonObject.voice() =
        StoryVoice(text("recorded"), getValue("pitch").jsonPrimitive.float, getValue("rate").jsonPrimitive.float)
}
