package com.littleheroes.core.data

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.IOException

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class WordHelpTest {
    private val asked = mutableListOf<Pair<String, Boolean>>()
    private var isOffline = false

    private fun TestScope.words() = Setup(
        this,
        homeServer = { path, headers, _ ->
            if (isOffline) throw IOException("offline")
            asked += path to ("Authorization" in headers)
            val body = when {
                "nope" in path -> """{"ok":false}"""
                "dictionary" in path -> """{"ok":true,"source":"Wiktionary","meanings":[{"definition":"A light you can carry."},{"definition":"Second"}]}"""
                else -> """{"ok":true,"parts":[{"letters":"l","sound":"l"},{"letters":"a","sound":"a"},{"letters":"","sound":"x"}]}"""
            }
            ServerAnswer(200, body.encodeToByteArray())
        },
    ).also { runCurrent() }.services.kid.words

    @Test
    fun `a word is explained once, and only the dictionary knows who asks`() = runTest {
        val words = words()
        val help = words.explain("Lantern")
        assertEquals(WordHelp("A light you can carry.", listOf("l", "a"), "Wiktionary"), help)
        assertEquals(help, words.explain("lantern"))
        assertEquals(setOf("/api/dictionary/define?word=lantern" to true, "/api/phonics/word?word=lantern" to false), asked.toSet())
        assertEquals(2, asked.size)
    }

    @Test
    fun `an unknown word or no internet is fine`() = runTest {
        val words = words()
        assertEquals(WordHelp(), words.explain("nope"))
        assertEquals(WordHelp(), words.explain("two words"))
        isOffline = true
        assertEquals(WordHelp(), words.explain("moon"))
    }
}
