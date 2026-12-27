package com.littleheroes.feature.quests

import com.littleheroes.core.contract.WebData
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

internal class PetFace(val name: String, val picture: String)

private val pets: Map<String, PetFace> by lazy {
    WebData.load("pets").jsonArray.map { it.jsonObject }.associate { pet ->
        fun word(key: String) = pet.getValue(key).jsonPrimitive.content
        word("id") to PetFace(word("shortName"), word("image"))
    }
}

/** Rex, for a kid without a pet and for a pet the family made itself. */
internal fun petOf(id: String?): PetFace = pets[id] ?: pets.getValue("1")
