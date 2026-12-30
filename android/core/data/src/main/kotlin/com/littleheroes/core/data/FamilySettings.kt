package com.littleheroes.core.data

import com.littleheroes.core.contract.BrushingSongs
import com.littleheroes.core.contract.LearningLevel
import kotlinx.coroutines.flow.Flow

/** What plays while a kid brushes. */
data class SongSettings(
    /** False plays the built-in beat instead of a video. */
    val showVideo: Boolean = true,
    /** The video stays small in the corner, and the villain opens the battle. */
    val isSmall: Boolean = false,
    /** How long the song plays before the battle starts. */
    val introSeconds: Int = 15,
    val songs: List<BrushingSongs.Song> = BrushingSongs.starters,
)

/** What YouTube says about a video. */
sealed interface SongCheck {
    data class Plays(val title: String) : SongCheck

    /** Private, deleted, or never there. */
    data object Missing : SongCheck

    /** Its owner doesn't let other apps play it. */
    data object Blocked : SongCheck

    /** YouTube couldn't be reached. */
    data object Unknown : SongCheck
}

/** Household settings behind the More tab. Changes need the parent's PIN, as in [ParentUnlock]. */
interface SettingsRepository {
    /** By kid ID. */
    val levels: Flow<Map<String, LearningLevel>>
    val songs: Flow<SongSettings>

    suspend fun setLevel(kid: Kid, level: LearningLevel)
    suspend fun setSongVideo(show: Boolean)
    suspend fun setSmallSongVideo(small: Boolean)
    suspend fun setSongIntro(seconds: Int)

    /** Needs no PIN: it only asks YouTube, and sends nothing but the video's ID. Never throws [HeroException]. */
    suspend fun checkSong(videoId: String): SongCheck

    /** [Reason.Refused] when the server's list is full. */
    suspend fun addSong(song: BrushingSongs.Song)
    suspend fun removeSong(song: BrushingSongs.Song)

    /** Adds the starter songs that are missing, as far as they fit. */
    suspend fun restoreStarterSongs()
}
