package com.littleheroes.feature.herohq

import com.littleheroes.core.contract.WebData
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

/** Fails when the web gets furniture, a villain or a room that this app has no words or picture for. */
@RunWith(RobolectricTestRunner::class)
class HqWordsTest {
    private fun all(name: String, key: String = "id") = WebData.load(name).jsonArray.mapTo(mutableSetOf()) { it.jsonObject.getValue(key).jsonPrimitive.content }

    @Test
    fun everythingHasWordsAndAPicture() {
        val rooms = all("hq_rooms")
        val furniture = all("hq_furniture")
        val treasures = all("trip_treasures")
        assertEquals(rooms + furniture + treasures, aboutWords.keys)
        assertTrue(trophyWords.keys.containsAll(all("bosses", "trophyRelicId")))
        val drawings = RuntimeEnvironment.getApplication().assets.list("hq").orEmpty().mapTo(mutableSetOf()) { it.removeSuffix(".svg") }
        assertTrue(drawings.containsAll(treasures + all("dental_badges") + drawnFurniture + drawnTrophies + setOf("night", "night_tall")))
        assertTrue(rooms.all { "room_$it" in drawings && "room_${it}_tall" in drawings })
    }
}
