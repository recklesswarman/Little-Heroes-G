package com.littleheroes.feature.pets

import com.littleheroes.core.contract.WebData
import com.littleheroes.core.kid.petHelp
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

/** Fails when the web gets a pet, a snack or a land that this app has no words or picture for. */
@RunWith(RobolectricTestRunner::class)
class PetWordsTest {
    private val context = RuntimeEnvironment.getApplication()

    private fun ids(list: JsonElement) = list.jsonArray.map { it.jsonObject.getValue("id").jsonPrimitive.content }
    private fun ids(name: String) = ids(WebData.load(name))
    private val pets = ids("pets")
    private val snacks = ids("pet_treats")
    private val moves = ids("pet_moves")
    private val lands = ids("trip_lands")
    private val gear = listOf("masks", "capes", "armor", "boots").flatMap { ids(WebData.load("pet_gear").jsonObject.getValue(it)) }

    @Test
    fun everythingHasWords() {
        assertEquals((pets + snacks + moves + lands + gear).toSet(), aboutWords.keys)
        assertEquals(pets.toSet(), petHelp.keys)
        assertEquals(snacks.toSet(), shortSnackNames.keys)
        assertEquals(moves.toSet(), moveNames.keys)
        val cards = WebData.load("trip_postcards").jsonArray.associate {
            it.jsonObject.getValue("biomeId").jsonPrimitive.content to (it.jsonObject.getValue("stories") as JsonArray).size
        }
        assertEquals(cards, stories.mapValues { it.value.size })
    }

    @Test
    fun everyHelpSentenceReads() {
        val help = petHelp.mapValues { context.getString(it.value, 20) }
        assertEquals("20 more coins for active play", help["1"])
        assertEquals("20% more XP for homework and reading", help["10"])
        assertTrue(help.values.none { "%%" in it || "%d" in it })
    }

    @Test
    fun drawingsAreInTheApp() {
        val drawings = context.assets.list("pets").orEmpty().map { it.removeSuffix(".svg") }
        assertTrue(drawings.containsAll(lands + gear + listOf("sponge", "egg_1", "egg_2", "egg_3")))
    }
}
