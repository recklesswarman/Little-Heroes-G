package com.littleheroes.core.data

import com.littleheroes.core.contract.StoryVoice
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.IOException
import kotlin.time.Duration.Companion.seconds

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class StoryVoiceDataTest {
    private val voice = StoryVoice("bm_george", 0.9f, 0.9f)
    private val id = "0123456789abcdef01234567"

    private data class Sent(val path: String, val headers: Map<String, String>, val json: String?)

    private class Pi(vararg answers: Any) : HomeServer {
        private val left = answers.toMutableList()
        val sent = mutableListOf<Sent>()
        override suspend fun send(path: String, headers: Map<String, String>, json: String?): ServerAnswer {
            sent += Sent(path, headers, json)
            return when (val next = if (left.size > 1) left.removeAt(0) else left[0]) {
                is Int -> ServerAnswer(next, ByteArray(0))
                is String -> ServerAnswer(200, next.encodeToByteArray())
                else -> throw IOException("offline")
            }
        }
    }

    @Test
    fun `a recording is asked for, waited for and fetched`() = runTest {
        val pi = Pi("""{"status":"rendering","id":"$id"}""", """{"status":"ready","id":"$id"}""", "sound")
        val setup = Setup(this, homeServer = pi)
        assertEquals("sound", setup.services.storyReading.recording(" Once  upon a time ", voice, 4.seconds)?.decodeToString())
        assertEquals(1500, currentTime)
        assertEquals("""{"text":"Once upon a time","voice":"bm_george"}""", pi.sent.first().json)
        assertEquals("/api/local/story-audio/$id.wav", pi.sent.last().path)
        assertNull(pi.sent.last().json)
        assertTrue(pi.sent.all { it.headers == mapOf("Authorization" to "Bearer token of uid_parent", "X-Household-Code" to "TESTFAM") })
    }

    @Test
    fun `without a recording in time there is none`() = runTest {
        val pi = Pi("""{"status":"rendering"}""")
        assertNull(Setup(this, homeServer = pi).services.storyReading.recording("Hi", voice, 4.seconds))
        assertEquals(4000, currentTime)
    }

    @Test
    fun `a Pi that is off, busy, strange or unreachable means no recording`() = runTest {
        for (answer in listOf("""{"status":"off"}""", """{"status":"failed"}""", """{"status":"ready","id":"../../secret"}""", "<html>", 429, 401, IOException())) {
            val pi = Pi(answer)
            assertNull(Setup(this, homeServer = pi).services.storyReading.recording("Hi", voice, 4.seconds))
            assertEquals("$answer", 1, pi.sent.size)
        }
    }

    @Test
    fun `nobody is asked when signed out`() = runTest {
        val pi = Pi("x")
        val setup = Setup(this, signIn = FakeSignIn(null), homeServer = pi)
        assertNull(setup.services.storyReading.recording("Hi", voice, 4.seconds))
        assertTrue(pi.sent.isEmpty())
    }

    @Test
    fun `each kid's own voice comes before the one for everyone`() = runTest {
        val setup = Setup(this)
        listOf("hero_1", "hero_2", "hero_3").forEach { setup.documents.put("$HOME/heroes/$it", "name" to it) }
        setup.documents.put(
            HOME,
            "parentSettings" to mapOf("bedtimeNarratorPetId" to "5", "bedtimeNarratorPetIdByHero" to mapOf("hero_1" to 13L, "hero_2" to null)),
            "pets" to listOf(
                mapOf("id" to "1", "name" to "Rex"),
                mapOf("id" to "custom_1", "name" to "Biscuit the Dog", "shortName" to "Biscuit", "archetype" to "beast", "isCustom" to true, "targetChildProfile" to "hero_1"),
                mapOf("id" to "custom_2", "name" to "Zip", "isCustom" to true, "targetChildProfile" to "all", "avatar" to "javascript:alert(1)"),
            ),
        )
        val family = setup.services.storyControls.family.first()
        assertEquals(mapOf("hero_1" to "13", "hero_3" to "5"), family.voices)
        assertEquals(listOf(HomemadePet("custom_1", "Biscuit", "beast", heroId = "hero_1"), HomemadePet("custom_2", "Zip")), family.homemadePets)
    }

    @Test
    fun `a voice is changed for one kid`() = runTest {
        val setup = Setup(this).unlocked()
        setup.services.storyControls.setVoice(Kid("hero_1", "Juniper"), null)
        assertEquals(
            listOf(mapOf("map" to "bedtimeNarratorPetIdByHero", "heroId" to "hero_1", "petId" to null)),
            setup.server.last("saveParentSettings").args["ops"],
        )
    }
}
