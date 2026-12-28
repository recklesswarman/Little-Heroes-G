package com.littleheroes.feature.profile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.security.MessageDigest

class HeroFacesTest {
    private val faces = HeroFaces { File("src/main/assets/faces/$it").readText() }

    private fun JsonObject.word(key: String) = getValue(key).jsonPrimitive.content

    /** The samples are the web's own faces, for four names and four rolls in every style. */
    @Test
    fun `every face is the very one the web draws`() {
        val samples = Json.parseToJsonElement(File("src/test/resources/faces.json").readText()).jsonArray.map { it.jsonObject }
        val rounds = samples.groupBy { Triple(it.word("name"), it.word("style"), it.getValue("roll").jsonPrimitive.int) }
        assertEquals(80, rounds.size)
        for ((round, web) in rounds) {
            val (name, style, roll) = round
            val drawn = faces.choices(name, faces.styles.single { it.id == style }, roll)
            assertEquals("$round", web.map { listOf(it.word("seed"), it.word("background"), it.word("sha256")) }, drawn.map { listOf(it.design.seed, it.design.background, sum(it.picture)) })
        }
    }

    private fun sum(text: String) = MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }
}
