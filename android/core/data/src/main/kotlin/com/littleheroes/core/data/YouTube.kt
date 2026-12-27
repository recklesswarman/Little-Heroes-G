package com.littleheroes.core.data

import com.littleheroes.core.contract.BrushingSongs
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI

internal data class WebAnswer(val status: Int, val text: String)

/** Fetches a public page. Throws [IOException] when it can't be reached. */
internal fun interface PublicWeb {
    suspend fun get(address: String): WebAnswer
}

internal class PlainWeb(private val io: CoroutineDispatcher = Dispatchers.IO) : PublicWeb {
    override suspend fun get(address: String): WebAnswer = withContext(io) {
        val connection = URI(address).toURL().openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = TIMEOUT_MS
            connection.readTimeout = TIMEOUT_MS
            val status = connection.responseCode
            val text = if (status == HttpURLConnection.HTTP_OK) {
                connection.inputStream.use { it.readUpTo(MAX_CHARS) }
            } else {
                ""
            }
            WebAnswer(status, text)
        } finally {
            connection.disconnect()
        }
    }

    /** An answer longer than expected is cut off instead of filling the memory. */
    private fun InputStream.readUpTo(limit: Int): String {
        val text = StringBuilder()
        val part = CharArray(4096)
        val reader = reader()
        while (text.length < limit) {
            val count = reader.read(part)
            if (count < 0) break
            text.appendRange(part, 0, count)
        }
        return text.toString()
    }

    private companion object {
        const val TIMEOUT_MS = 8_000
        const val MAX_CHARS = 64 * 1024
    }
}

/** Asks for the video's title, and whether it may play inside other apps, as `lookUpYouTubeVideo` does on the web. */
internal suspend fun PublicWeb.checkSong(videoId: String): SongCheck {
    require(BrushingSongs.isVideoId(videoId)) { "Not a video ID" }
    val answer = try {
        get("https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3D$videoId")
    } catch (_: IOException) {
        return SongCheck.Unknown
    }
    return when (answer.status) {
        HttpURLConnection.HTTP_OK -> {
            val video = parseJsonObject(answer.text) ?: return SongCheck.Unknown
            SongCheck.Plays(video.text("title")?.take(BrushingSongs.MAX_TITLE_LENGTH) ?: BrushingSongs.UNNAMED)
        }
        HttpURLConnection.HTTP_UNAUTHORIZED, HttpURLConnection.HTTP_FORBIDDEN -> SongCheck.Blocked
        HttpURLConnection.HTTP_BAD_REQUEST, HttpURLConnection.HTTP_NOT_FOUND -> SongCheck.Missing
        else -> SongCheck.Unknown
    }
}
