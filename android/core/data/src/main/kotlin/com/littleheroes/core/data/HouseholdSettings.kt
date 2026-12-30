package com.littleheroes.core.data

import com.littleheroes.core.contract.BrushingSongs
import com.littleheroes.core.contract.BrushingSongs.Song
import com.littleheroes.core.contract.LearningLevel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapNotNull

/**
 * The household document's `parentSettings`, and what each kid's profile says about learning.
 * Only the server writes them for this app, because it checks the parent session.
 */
internal class HouseholdSettings(
    private val documents: Documents,
    private val account: StateFlow<Account>,
    private val ledger: Ledger,
    private val session: ParentSession,
    private val web: PublicWeb,
    scope: CoroutineScope,
    stopTimeoutMillis: Long,
) : SettingsRepository {
    override val levels = account.sharedLive(scope, stopTimeoutMillis) { home ->
        documents.watchAll("households/${home.householdCode}/heroes")
            .list { docs -> docs.map { it.id to it.level() } }
            .map { it.toMap() }
    }

    override val songs = account.sharedLive(scope, stopTimeoutMillis) { home ->
        documents.watch("households/${home.householdCode}", SETTINGS)
            // The household always exists on the server, so nothing there means it hasn't loaded.
            .mapNotNull { seen -> seen.value?.let { it[SETTINGS].asFields().toSongSettings() } }
    }

    override suspend fun setLevel(kid: Kid, level: LearningLevel) {
        val code = account.ready().householdCode
        session.withParent(WaitingTask(ParentTask.ChangeLevel, kid.name)) {
            ledger.run(code, "saveKidLearning", "heroId" to kid.id, "gameDifficulty" to level.key)
        }
    }

    override suspend fun setSongVideo(show: Boolean) = save("patch" to mapOf("battleVideoEnabled" to show))

    override suspend fun setSmallSongVideo(small: Boolean) = save("patch" to mapOf("battleSmallSongVideo" to small))

    override suspend fun setSongIntro(seconds: Int) = save("patch" to mapOf("battleVideoIntroDelaySec" to seconds))

    override suspend fun checkSong(videoId: String): SongCheck = web.checkSong(videoId)

    // Single additions and removals, never the whole list: another phone may have changed it too.
    override suspend fun addSong(song: Song) = save("ops" to listOf(adding(song)))

    override suspend fun removeSong(song: Song) =
        save("ops" to listOf(mapOf("list" to SONGS, "op" to "remove", "value" to mapOf("id" to song.id))))

    override suspend fun restoreStarterSongs() {
        val household = heroErrors { documents.get("households/${account.ready().householdCode}", SETTINGS) }
            ?: throw HeroException(Reason.NoLongerThere)
        val songs = household[SETTINGS].asFields().toSongSettings().songs
        val missing = BrushingSongs.starters.filter { starter -> songs.none { it.id == starter.id } }
            .take(BrushingSongs.MAX_SONGS - songs.size)
        if (missing.isNotEmpty()) save("ops" to missing.map(::adding))
    }

    private fun adding(song: Song) =
        mapOf("list" to SONGS, "op" to "add", "value" to mapOf("id" to song.id, "title" to song.title))

    private suspend fun save(change: Pair<String, Any>) {
        val code = account.ready().householdCode
        session.withParent(WaitingTask(ParentTask.ChangeSongs)) { ledger.run(code, "saveParentSettings", change) }
    }

    private companion object {
        const val SETTINGS = "parentSettings"
        const val SONGS = "battleVideos"
    }
}

internal fun Doc.level(): LearningLevel = LearningLevel.of(
    gameDifficulty = fields.text("gameDifficulty"),
    readingLevel = fields.text("readingLevel"),
    storyAgeBand = fields["storyProfile"].asFields()?.text("ageBand"),
)

/** Settings nobody changed yet are missing, and get the web's defaults (src/data/parentSettingsSchema.js). */
internal fun Fields?.toSongSettings(): SongSettings {
    val saved = this.orEmpty()
    return SongSettings(
        // Older data saved switches as "anything but false is on".
        showVideo = saved["battleVideoEnabled"] != false,
        isSmall = saved["battleSmallSongVideo"] == true,
        introSeconds = saved.number("battleVideoIntroDelaySec")?.takeIf { it in 0..30 }?.toInt() ?: 15,
        songs = BrushingSongs.resolve(
            (saved["battleVideos"] as? List<*>)?.map { entry ->
                val song = entry.asFields()
                (song?.get("id") as? String) to (song?.get("title") as? String)
            },
        ),
    )
}
