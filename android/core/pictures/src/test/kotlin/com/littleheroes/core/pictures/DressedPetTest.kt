package com.littleheroes.core.pictures

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class DressedPetTest {
    @Test
    fun `every pet of the web has its own places`() {
        val pets = File("src/main/assets/cutouts").listFiles().orEmpty().map { it.nameWithoutExtension }.toSet()
        assertEquals(pets, petFits.keys)
        assertTrue(petFits.values.all { fit -> listOf(fit.head, fit.back, fit.chest, fit.feet).all { it.x in 0f..1f && it.y in 0f..1f } })
        assertEquals(petFits.getValue("rex"), fitOf("https://example.com/assets/pets/rex.webp"))
    }
}
