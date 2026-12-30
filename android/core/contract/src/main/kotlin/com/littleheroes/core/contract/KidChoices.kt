package com.littleheroes.core.contract

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** What a parent picks from for a kid, from the web app's own lists. */
object KidChoices {
    /** [url] is what the kid's profile saves. */
    data class Avatar(val url: String, val label: String)
    data class Habit(val id: String, val label: String)

    private val data by lazy { WebData.load("kid_choices").jsonObject }

    val avatars: List<Avatar> by lazy { list("avatars") { Avatar(it.text("url"), it.text("label")) } }
    val interests: List<String> by lazy { list("interests") { it.jsonPrimitive.content } }
    val habits: List<Habit> by lazy { list("habits") { Habit(it.text("id"), it.text("label")) } }

    const val MAX_INTERESTS = 8
    const val MAX_HABITS = 6

    private fun <T> list(name: String, read: (JsonElement) -> T) = data.getValue(name).jsonArray.map(read)
    private fun JsonElement.text(key: String) = jsonObject.getValue(key).jsonPrimitive.content
}
