package com.littleheroes.core.testing

import com.littleheroes.core.data.WordHelp
import com.littleheroes.core.data.WordHelpRepository

class FakeWordHelp(private val record: (String) -> Unit) : WordHelpRepository {
    val known = mutableMapOf("lantern" to WordHelp("A light with a handle that you can carry around.", listOf("l", "a", "n", "t", "er", "n")))

    override suspend fun explain(word: String): WordHelp {
        record("explain $word")
        return known[word.lowercase()] ?: WordHelp()
    }
}
