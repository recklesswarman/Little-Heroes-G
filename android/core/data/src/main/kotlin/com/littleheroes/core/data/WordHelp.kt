package com.littleheroes.core.data

import java.io.IOException
import java.net.URLEncoder
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope

/** What a word means and how to sound it out. Either can be missing. */
data class WordHelp(
    val meaning: String? = null,
    /** Its letters, in the pieces that make one sound each. */
    val parts: List<String> = emptyList(),
    /** Who wrote the meaning, when the license asks us to say so. */
    val source: String? = null,
)

interface WordHelpRepository {
    /** Empty when nobody knows, or without a connection. The tablet can still say the word. */
    suspend fun explain(word: String): WordHelp
}

/** Follows src/services/wordHelperService.js. The server leaves out words that aren't for children. */
internal class ServerWordHelp(private val home: KidHome, private val server: HomeServer, private val idToken: suspend () -> String?) : WordHelpRepository {
    private val known = ConcurrentHashMap<String, WordHelp>()

    override suspend fun explain(word: String): WordHelp {
        val plain = word.lowercase(Locale.ROOT).replace('’', '\'')
        if (!oneWord.matches(plain)) return WordHelp()
        known[plain]?.let { return it }
        val query = "word=" + URLEncoder.encode(plain, "UTF-8")
        val (meaning, sounds) = coroutineScope {
            val meaning = async { memberHeaders()?.let { ask("/api/dictionary/define?$query", it) } }
            val sounds = async { ask("/api/phonics/word?$query", emptyMap()) }
            meaning.await() to sounds.await()
        }
        val first = (meaning?.get("meanings") as? List<*>)?.firstOrNull().asFields()
        val help = WordHelp(
            meaning = first?.text("definition"),
            parts = (sounds?.get("parts") as? List<*>).orEmpty().mapNotNull { it.asFields()?.text("letters") }.take(MAX_PARTS),
            source = meaning?.text("source"),
        )
        if (help.meaning != null) known[plain] = help
        return help
    }

    private suspend fun memberHeaders(): Map<String, String>? = try {
        heroErrors { idToken() }?.let { mapOf("Authorization" to "Bearer $it", "X-Household-Code" to home.account.ready().householdCode) }
    } catch (_: HeroException) {
        null
    }

    private suspend fun ask(path: String, headers: Map<String, String>): Fields? = try {
        val answer = server.send(path, headers, null)
        parseJsonObject(answer.body.decodeToString())?.takeIf { answer.status in 200..299 && it["ok"] == true }
    } catch (_: IOException) {
        null
    }

    private companion object {
        val oneWord = Regex("[a-z]{1,24}(?:'[a-z]{1,3})?")
        const val MAX_PARTS = 20
    }
}
