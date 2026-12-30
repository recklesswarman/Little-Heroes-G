package com.littleheroes.feature.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.contract.BrushingSongs
import com.littleheroes.core.contract.BrushingSongs.Song
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.SettingsRepository
import com.littleheroes.core.data.SongCheck
import com.littleheroes.core.data.SongSettings
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

internal data class SongsState(
    val saved: Load<SongSettings> = Load.Loading,
    /** How it will be once the change that is being saved went through. */
    val saving: SongSettings? = null,
    val link: String = "",
    /** True while a new link is looked up and saved. */
    val adding: Boolean = false,
    val linkIsBad: Boolean = false,
    val note: Note? = null,
) {
    val shown: SongSettings? get() = saving ?: saved.value
    val busy: Boolean get() = saving != null || adding
}

internal class SongsViewModel(private val services: HeroServices) : ViewModel() {
    private val tries = MutableStateFlow(0)
    private val _state = MutableStateFlow(SongsState())
    val state: StateFlow<SongsState> = _state.asStateFlow()

    init {
        viewModelScope.launch {
            services.settings.songs.load(tries).collect { saved -> _state.update { it.copy(saved = saved) } }
        }
    }

    fun retry() = tries.update { it + 1 }

    fun type(link: String) = _state.update { it.copy(link = link, linkIsBad = false, note = null) }

    fun showVideo(show: Boolean) = save(null, { copy(showVideo = show) }) { setSongVideo(show) }

    fun showSmall(small: Boolean) = save(null, { copy(isSmall = small) }) { setSmallSongVideo(small) }

    fun setIntro(seconds: Int) = save(null, { copy(introSeconds = seconds) }) { setSongIntro(seconds) }

    fun remove(song: Song) =
        save(Note(R.string.songs_removed, song.title), { copy(songs = songs - song) }) { removeSong(song) }

    fun restoreStarters() = save(
        Note(R.string.songs_restored),
        { copy(songs = (songs + BrushingSongs.starters).distinctBy { it.id }.take(BrushingSongs.MAX_SONGS)) },
    ) { restoreStarterSongs() }

    fun add() {
        val now = _state.value
        val songs = now.shown?.songs ?: return
        if (now.busy) return
        val id = BrushingSongs.videoIdIn(now.link) ?: return refuse(R.string.songs_not_a_link)
        if (songs.any { it.id == id }) return refuse(R.string.songs_already_there)
        if (songs.size >= BrushingSongs.MAX_SONGS) return refuse(R.string.songs_full)
        _state.update { it.copy(adding = true, note = null, linkIsBad = false) }
        viewModelScope.launch {
            try {
                when (val check = services.settings.checkSong(id)) {
                    SongCheck.Missing -> refuse(R.string.songs_missing)
                    SongCheck.Blocked -> refuse(R.string.songs_blocked)
                    is SongCheck.Plays -> saveNew(Song(id, check.title), Note(R.string.songs_added, check.title))
                    SongCheck.Unknown -> saveNew(Song(id, BrushingSongs.UNNAMED), Note(R.string.songs_added_unchecked))
                }
            } finally {
                _state.update { it.copy(adding = false) }
            }
        }
    }

    /** The link stays in the box if this fails, so the parent can press Add again. */
    private suspend fun saveNew(song: Song, done: Note) {
        try {
            services.settings.addSong(song)
            _state.update { state ->
                val songs = state.saved.value
                val saved = if (songs == null || songs.songs.any { it.id == song.id }) state.saved else Load.Ready(songs.copy(songs = songs.songs + song))
                state.copy(saved = saved, link = "", note = done)
            }
        } catch (e: HeroException) {
            if (e.reason == Reason.Refused) refuse(R.string.songs_full) else _state.update { it.copy(note = e.toNote()) }
        }
    }

    private fun refuse(why: Int) = _state.update { it.copy(linkIsBad = true, note = problem(why)) }

    /** One change at a time: the page is held until it is saved or undone. */
    private fun save(
        done: Note?,
        change: SongSettings.() -> SongSettings,
        send: suspend SettingsRepository.() -> Unit,
    ) {
        val now = _state.value
        val old = now.shown ?: return
        val new = old.change()
        if (now.busy || new == old) return
        _state.update { it.copy(saving = new, note = null, linkIsBad = false) }
        viewModelScope.launch {
            try {
                services.settings.send()
                _state.update { it.copy(saved = Load.Ready(new), saving = null, note = done) }
            } catch (e: HeroException) {
                _state.update { it.copy(saving = null, note = e.toNote()) }
            }
        }
    }
}
