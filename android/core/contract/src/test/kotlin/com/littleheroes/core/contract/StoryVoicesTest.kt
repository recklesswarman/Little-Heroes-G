package com.littleheroes.core.contract

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class StoryVoicesTest {
    @Test
    fun everyPetHasAVoice() {
        assertEquals(24, StoryVoices.pets.map { it.id }.toSet().size)
        assertEquals("Rex", StoryVoices.pets.first().name)
        assertTrue(StoryVoices.pets.all { it.voice.recorded.isNotEmpty() && it.voice.pitch in 0.5f..2f && it.voice.rate in 0.5f..2f })
    }

    @Test
    fun aHomemadePetSoundsLikeItsKind() {
        assertEquals(StoryVoices.ofKind("mystic"), StoryVoices.ofKind(" Dragon "))
        assertEquals(StoryVoices.ofKind("dino"), StoryVoices.ofKind("spaceship"))
        assertEquals(StoryVoices.ofKind("dino"), StoryVoices.ofKind(null))
    }
}
