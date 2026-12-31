package com.littleheroes.core.data

import com.littleheroes.core.contract.StoryVoice
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import kotlin.time.Duration
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.Duration.Companion.seconds

/** Text read aloud on the family Pi. */
interface StoryReadingRepository {
    /**
     * The recording as a WAV file, or null when there is none within [patience]: no Pi, no connection, or
     * not finished yet. Asking also starts the recording, so it is often ready the next time.
     */
    suspend fun recording(text: String, voice: StoryVoice, patience: Duration): ByteArray?
}

internal class ServerAnswer(val status: Int, val body: ByteArray)

/** The web app's own server. Throws [IOException] when it can't be reached. */
internal fun interface HomeServer {
    /** Posts [json], or gets [path] without it. */
    suspend fun send(path: String, headers: Map<String, String>, json: String?): ServerAnswer
}

internal class HostedServer(private val io: CoroutineDispatcher = Dispatchers.IO) : HomeServer {
    override suspend fun send(path: String, headers: Map<String, String>, json: String?): ServerAnswer = withContext(io) {
        val connection = URI(WEB_ORIGIN + path).toURL().openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = TIMEOUT_MS
            connection.readTimeout = when (path) {
                STORY_PATH -> STORY_TIMEOUT_MS
                PAINT_PATH, STUDIO_PICTURE_PATH, STUDIO_DRAWING_PATH -> PAINT_TIMEOUT_MS
                NETGUARD_PATH, CALENDAR_PATH, STUDIO_WORDS_PATH -> RELAY_TIMEOUT_MS
                // Writing takes a while: the web app's server waits up to 45 seconds for the report.
                "/api/rex/parent-report", "/api/gemini/chat" -> AI_TIMEOUT_MS
                else -> TIMEOUT_MS
            }
            // The sign-in token must not follow a redirect to another address.
            connection.instanceFollowRedirects = false
            headers.forEach(connection::setRequestProperty)
            if (json != null) {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(json.encodeToByteArray()) }
            }
            val status = connection.responseCode
            // A refusal says why in its body.
            val answer = if (status in 200..299) connection.inputStream else connection.errorStream
            ServerAnswer(status, answer?.use { it.readBytes() } ?: ByteArray(0))
        } finally {
            connection.disconnect()
        }
    }

    private companion object {
        const val TIMEOUT_MS = 15_000

        /** The web app's server waits up to 20 seconds for the family Pi. */
        const val RELAY_TIMEOUT_MS = 25_000
        const val AI_TIMEOUT_MS = 50_000

        /** The first chapter is planned, written and checked before anything comes back. */
        const val STORY_TIMEOUT_MS = 90_000
        const val PAINT_TIMEOUT_MS = 45_000
    }
}

/** Follows src/services/kokoroAudioClient.js. The server only answers a signed-in member of the household. */
internal class PiReading(
    private val server: HomeServer,
    private val account: StateFlow<Account>,
    private val idToken: suspend () -> String?,
) : StoryReadingRepository {
    override suspend fun recording(text: String, voice: StoryVoice, patience: Duration): ByteArray? {
        val words = text.replace(Regex("\\s+"), " ").trim()
        val home = account.value as? Account.Ready ?: return null
        if (words.isEmpty()) return null
        val headers = try {
            mapOf("Authorization" to "Bearer ${heroErrors { idToken() } ?: return null}", "X-Household-Code" to home.householdCode)
        } catch (_: HeroException) {
            return null
        }
        val request = toJson(mapOf("text" to words, "voice" to voice.recorded)).toString()
        return withTimeoutOrNull(patience) {
            try {
                var id: String? = null
                while (id == null) {
                    val answer = server.send("/api/local/story-audio", headers, request)
                    val recording = parseJsonObject(answer.body.decodeToString()).takeIf { answer.status in 200..299 }
                    when (recording?.text("status")) {
                        "ready" -> id = recording.text("id")?.takeIf(recordingId::matches) ?: return@withTimeoutOrNull null
                        "rendering" -> delay(1500.milliseconds)
                        else -> return@withTimeoutOrNull null
                    }
                }
                server.send("/api/local/story-audio/$id.wav", headers, null).takeIf { it.status == HttpURLConnection.HTTP_OK }?.body
            } catch (_: IOException) {
                null
            }
        }
    }

    private companion object {
        val recordingId = Regex("[a-f0-9]{24}")
    }
}

/** How long a sample may keep the parent waiting, as on the web. */
val SAMPLE_PATIENCE = 4.seconds
