package com.littleheroes.core.contract

import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.net.URI
import java.net.URISyntaxException
import java.net.URLDecoder

/** The brushing song rules of src/data/battleVideos.js. The tests compare both. */
object BrushingSongs {
    /** A YouTube video a battle may play. */
    data class Song(val id: String, val title: String)

    const val MAX_SONGS = 20
    const val MAX_TITLE_LENGTH = 100
    const val UNNAMED = "YouTube video"

    /** What plays until a parent changes the list. */
    val starters: List<Song> by lazy {
        WebData.load("starter_songs").jsonArray.map { it.jsonObject }.map { song ->
            Song(song.getValue("id").jsonPrimitive.content, song.getValue("title").jsonPrimitive.content)
        }
    }

    private val videoId = Regex("[A-Za-z0-9_-]{11}")
    private val webAddress = Regex("^https?://", RegexOption.IGNORE_CASE)
    private val youTubeHosts = setOf("youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com")
    private val idInPath = setOf("shorts", "embed", "live", "v")

    /** The video a pasted link leads to, or null when it isn't a link to a YouTube video. */
    fun videoIdIn(text: String): String? {
        val raw = text.trim()
        val link = try {
            URI(if (webAddress.containsMatchIn(raw)) raw else "https://$raw")
        } catch (_: URISyntaxException) {
            return null
        }
        val host = link.host?.lowercase()?.removePrefix("www.") ?: return null
        val parts = link.rawPath.orEmpty().split('/').filter { it.isNotEmpty() }
        val id = when {
            host == "youtu.be" -> parts.firstOrNull()
            host !in youTubeHosts -> null
            parts.firstOrNull() in idInPath -> parts.getOrNull(1)
            else -> link.rawQuery.orEmpty().split('&').firstOrNull { it.startsWith("v=") }?.removePrefix("v=")?.let(::decoded)
        }
        return id?.takeIf(::isVideoId)
    }

    private fun decoded(value: String): String? = try {
        URLDecoder.decode(value, "UTF-8")
    } catch (_: IllegalArgumentException) {
        null
    }

    fun isVideoId(id: String) = videoId.matches(id)

    /** The household's list: valid, without repeats, at most [MAX_SONGS]. Null means it was never changed. */
    fun resolve(saved: List<Pair<String?, String?>>?): List<Song> {
        if (saved == null) return starters
        return saved.mapNotNull { (id, title) ->
            if (id == null || !isVideoId(id)) return@mapNotNull null
            Song(id, title?.trim()?.take(MAX_TITLE_LENGTH)?.ifEmpty { null } ?: UNNAMED)
        }.distinctBy { it.id }.take(MAX_SONGS)
    }
}
