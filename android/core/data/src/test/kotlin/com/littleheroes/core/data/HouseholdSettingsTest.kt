package com.littleheroes.core.data

import com.littleheroes.core.contract.BrushingSongs
import com.littleheroes.core.contract.BrushingSongs.Song
import com.littleheroes.core.contract.LearningLevel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.IOException

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class HouseholdSettingsTest {
    private val song = Song("aaaaaaaaaa1", "A song")
    private val own = "deviceId" to "dev_this"

    private fun Setup.settingsAre(vararg settings: Pair<String, Any?>) = apply { documents.put(HOME, "parentSettings" to mapOf(*settings)) }
    private suspend fun TestScope.ready(vararg settings: Pair<String, Any?>) = Setup(this).settingsAre(*settings).unlocked()
    private fun saved(song: Song) = mapOf("id" to song.id, "title" to song.title)

    @Test
    fun `levels come from each kid's profile`() = runTest {
        val setup = Setup(this)
        setup.documents.put("$HOME/heroes/hero_1", "gameDifficulty" to "hard", "readingLevel" to "early")
        setup.documents.put("$HOME/heroes/hero_2", "storyProfile" to mapOf("ageBand" to "3-4"))
        setup.documents.put("$HOME/heroes/hero_3", "name" to "New")
        assertEquals(
            mapOf("hero_1" to LearningLevel.Hard, "hero_2" to LearningLevel.Easy, "hero_3" to LearningLevel.Medium),
            setup.services.settings.levels.first(),
        )
    }

    @Test
    fun `settings nobody changed have the web's defaults`() = runTest {
        val setup = Setup(this).settingsAre()
        assertEquals(SongSettings(showVideo = true, isSmall = false, introSeconds = 15, songs = BrushingSongs.starters), setup.services.settings.songs.first())
    }

    @Test
    fun `odd values count as not changed`() = runTest {
        val setup = Setup(this).settingsAre("battleVideoEnabled" to "yes", "battleVideoIntroDelaySec" to 90, "battleVideos" to "none")
        assertEquals(SongSettings(), setup.services.settings.songs.first())
    }

    @Test
    fun `saved songs are read, also an emptied list`() = runTest {
        val setup = Setup(this).settingsAre("battleVideoEnabled" to false, "battleVideoIntroDelaySec" to 5L, "battleVideos" to listOf(saved(song), 3))
        assertEquals("a small video was never asked for", SongSettings(showVideo = false, introSeconds = 5, songs = listOf(song)), setup.services.settings.songs.first())
        setup.settingsAre("battleSmallSongVideo" to true)
        runCurrent()
        assertTrue(setup.services.settings.songs.first().isSmall)
        setup.settingsAre("battleVideos" to listOf(saved(song)))
        runCurrent()
        assertEquals(false, setup.services.settings.songs.first().isSmall)
        setup.settingsAre("battleVideos" to emptyList<Any>())
        runCurrent()
        assertEquals(emptyList<Song>(), setup.services.settings.songs.first().songs)
    }

    @Test
    fun `a change waits for the PIN`() = runTest {
        val setup = Setup(this).settingsAre()
        setup.serverUnlocksWith1234()
        val job = backgroundScope.launch { setup.services.settings.setLevel(Kid("hero_1", "Juniper"), LearningLevel.Easy) }
        runCurrent()
        assertTrue(setup.server.actions().isEmpty())
        assertEquals(listOf(WaitingTask(ParentTask.ChangeLevel, "Juniper")), setup.services.unlock.waitingTasks.value)
        setup.services.unlock.unlockWithPin("1234")
        job.join()
        assertEquals(mapOf("heroId" to "hero_1", "gameDifficulty" to "easy", own), setup.server.last("saveKidLearning").args)
    }

    @Test
    fun `nothing is written around the server`() = runTest {
        val setup = ready()
        val before = setup.documents.saved.value
        with(setup.services.settings) {
            setLevel(Kid("hero_1", "Juniper"), LearningLevel.Hard)
            setSongVideo(false)
            setSongIntro(5)
            addSong(song)
            removeSong(BrushingSongs.starters.first())
        }
        assertEquals(before, setup.documents.saved.value)
        assertEquals(listOf("saveKidLearning") + List(4) { "saveParentSettings" }, setup.server.actions())
    }

    private fun adding(song: Song) = mapOf("list" to "battleVideos", "op" to "add", "value" to saved(song))

    @Test
    fun `a song is added or removed by itself, so another phone's songs stay`() = runTest {
        val setup = ready()
        setup.services.settings.addSong(song)
        assertEquals(mapOf("ops" to listOf(adding(song)), own), setup.server.last("saveParentSettings").args)
        setup.services.settings.removeSong(song)
        val removing = mapOf("list" to "battleVideos", "op" to "remove", "value" to mapOf("id" to song.id))
        assertEquals(mapOf("ops" to listOf(removing), own), setup.server.last("saveParentSettings").args)
    }

    @Test
    fun `switches are sent as whole values`() = runTest {
        val setup = ready()
        setup.services.settings.setSongIntro(5)
        assertEquals(mapOf("patch" to mapOf("battleVideoIntroDelaySec" to 5), own), setup.server.last("saveParentSettings").args)
    }

    @Test
    fun `only missing starter songs come back, as far as they fit`() = runTest {
        val setup = ready("battleVideos" to listOf(saved(song), saved(BrushingSongs.starters[1])))
        setup.services.settings.restoreStarterSongs()
        assertEquals(listOf(BrushingSongs.starters[0], BrushingSongs.starters[2]).map(::adding), setup.server.last("saveParentSettings").args["ops"])

        setup.settingsAre("battleVideos" to List(19) { mapOf("id" to "video_id_%02d".format(it), "title" to "Song $it") })
        setup.services.settings.restoreStarterSongs()
        assertEquals(listOf(adding(BrushingSongs.starters[0])), setup.server.last("saveParentSettings").args["ops"])
    }

    // YouTube

    private suspend fun answer(status: Int, text: String = "") = PublicWeb { WebAnswer(status, text) }.checkSong(song.id)

    @Test
    fun `what YouTube says about a video`() = runTest {
        assertEquals(SongCheck.Plays("Tooth party"), answer(200, """{"title":" Tooth party ","author_name":"X"}"""))
        assertEquals(SongCheck.Plays("YouTube video"), answer(200, """{"title":""}"""))
        assertEquals(SongCheck.Unknown, answer(200, "<html>"))
        assertEquals(listOf(SongCheck.Blocked, SongCheck.Blocked), listOf(answer(401), answer(403)))
        assertEquals(listOf(SongCheck.Missing, SongCheck.Missing), listOf(answer(400), answer(404)))
        assertEquals(SongCheck.Unknown, answer(500))
        assertEquals(SongCheck.Unknown, PublicWeb { throw IOException("offline") }.checkSong(song.id))
    }

    @Test
    fun `YouTube only learns the video's ID`() = runTest {
        var asked = ""
        PublicWeb { address -> WebAnswer(404, "").also { asked = address } }.checkSong(song.id)
        assertEquals("https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3Daaaaaaaaaa1", asked)
    }
}
