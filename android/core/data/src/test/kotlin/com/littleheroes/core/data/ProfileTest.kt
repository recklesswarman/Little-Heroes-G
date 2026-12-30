package com.littleheroes.core.data

import com.littleheroes.core.contract.LearningLevel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class ProfileTest {
    private val documents = FakeDocuments().apply {
        put("$HOME/heroes/hero_1", "id" to "hero_1", "name" to "Juniper", "role" to "Dragon Friend", "gameDifficulty" to "hard", "avatar" to "data:image/jpeg;base64,AAAA")
        put("$HOME/heroes/hero_2", "id" to "hero_2", "name" to "Otis", "avatar" to "data:image/svg+xml;base64,AAAA", "avatarDesign" to mapOf("style" to "bottts"))
        put("$HOME/wallets/hero_1", "balances" to mapOf("GOLD_POINTS" to 1L))
    }

    @Test
    fun `cards show every kid, and a picture changes only the one who plays`() = runTest {
        val setup = Setup(this, documents, device = FakeDevice().apply { kidId = "hero_1" })
        val profile = setup.services.kid.profile
        runCurrent()
        val (juniper, otis) = profile.kids.first()
        assertEquals(listOf<Any?>("Dragon Friend", LearningLevel.Hard, 1, true), listOf(juniper.role, juniper.learningLevel, juniper.heroLevel, juniper.hasPhoto))
        assertEquals(listOf<Any?>("Little Hero Adventurer", false), listOf(otis.role, otis.hasPhoto))
        assertNull(otis.heroLevel)

        profile.setPicture("data:image/svg+xml;base64,BBBB", FaceDesign("bottts", "Juniper-0-1", "c0aede"))
        runCurrent()
        val saved = documents.saved.value.getValue("$HOME/heroes/hero_1")
        assertEquals("data:image/svg+xml;base64,BBBB", saved["avatar"])
        assertEquals(mapOf("style" to "bottts", "seed" to "Juniper-0-1", "background" to "c0aede"), saved["avatarDesign"])
        assertEquals(listOf(false, false), profile.kids.first().map { it.hasPhoto })
        assertEquals("data:image/svg+xml;base64,AAAA", documents.saved.value.getValue("$HOME/heroes/hero_2")["avatar"])
    }
}
