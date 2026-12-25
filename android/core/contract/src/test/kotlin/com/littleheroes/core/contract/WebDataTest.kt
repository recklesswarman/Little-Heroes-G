package com.littleheroes.core.contract

import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class WebDataTest {
    @Test
    fun readsDataExportedFromTheWeb() {
        val bosses = WebData.load("bosses").jsonArray.map { it.jsonObject.getValue("id").jsonPrimitive.content }
        assertEquals(bosses.size, bosses.toSet().size)
        assertEquals(5, WebData.load("brushing_zones").jsonArray.size)
    }

    @Test
    fun anUnknownNameFailsClearly() {
        assertThrows(IllegalArgumentException::class.java) { WebData.load("nope") }
    }
}
