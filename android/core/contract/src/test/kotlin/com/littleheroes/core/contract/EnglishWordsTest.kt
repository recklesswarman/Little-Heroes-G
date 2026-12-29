package com.littleheroes.core.contract

import org.junit.Assert.assertEquals
import org.junit.Test

class EnglishWordsTest {
    @Test
    fun `real words are found, and the usual mistakes are not`() {
        val real = setOf("friend", "their", "there", "were", "cat", "gray", "grey", "colour")
        assertEquals(real, EnglishWords.among(real + listOf("thier", "freind", "becuse", "Friend", "")))
    }
}
