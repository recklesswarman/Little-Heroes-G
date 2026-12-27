package com.littleheroes.feature.settings

import com.littleheroes.core.contract.BrushingSongs
import com.littleheroes.core.contract.BrushingSongs.Song
import com.littleheroes.core.contract.LearningLevel
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.SongCheck
import com.littleheroes.core.testing.FakeHeroServices
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ViewModelsTest {
    private val family = FakeHeroServices()
    private val juniper = Kid("hero_1", "Juniper")

    @Before fun setUp() = Dispatchers.setMain(StandardTestDispatcher())
    @After fun tearDown() = Dispatchers.resetMain()

    private fun TestScope.levels() = LevelsViewModel(family).also { runCurrent() }
    private fun TestScope.songs() = SongsViewModel(family).also { runCurrent() }
    private fun LevelsViewModel.level() = state.value.shown!!.first { it.kid.id == juniper.id }.level

    // Levels

    @Test
    fun aPickedLevelShowsAtOnceAndIsSaved() = runTest {
        val model = levels()
        assertEquals(LearningLevel.Medium, model.level())
        model.pick(juniper, LearningLevel.Hard)
        assertEquals(LearningLevel.Hard, model.level())
        runCurrent()
        assertEquals(LearningLevel.Hard, model.level())
        assertTrue(model.state.value.saving.isEmpty())
        assertEquals(listOf("setLevel hero_1 hard"), family.calls)
    }

    @Test
    fun aLevelThatDidNotSaveGoesBackAndSaysWhy() = runTest {
        val model = levels()
        family.failWith = Reason.Cancelled
        model.pick(juniper, LearningLevel.Hard)
        runCurrent()
        assertEquals(LearningLevel.Medium, model.level())
        assertEquals(mapOf("hero_1" to problem(R.string.settings_problem_locked)), model.state.value.notes)
    }

    @Test
    fun theSameLevelIsNotSavedAgain() = runTest {
        levels().pick(juniper, LearningLevel.Medium)
        runCurrent()
        assertTrue(family.calls.isEmpty())
    }

    // Songs

    private fun SongsViewModel.add(link: String) {
        type(link)
        add()
    }

    private val SongsViewModel.note get() = state.value.note
    private val SongsViewModel.ids get() = state.value.shown!!.songs.map { it.id }

    @Test
    fun aNewSongIsCheckedAndAdded() = runTest {
        val model = songs()
        model.add("https://youtu.be/aaaaaaaaaa1?si=x")
        assertTrue(model.state.value.adding)
        runCurrent()
        assertEquals(listOf("checkSong aaaaaaaaaa1", "addSong aaaaaaaaaa1 Two-minute tooth party"), family.calls)
        assertEquals(Note(R.string.songs_added, "Two-minute tooth party"), model.note)
        assertEquals("", model.state.value.link)
        assertFalse(model.state.value.adding)
        assertEquals("aaaaaaaaaa1", model.ids.last())
    }

    @Test
    fun linksThatCannotBeAddedSayWhyAndAskNobody() = runTest {
        val model = songs()
        model.add("https://example.com/watch?v=aaaaaaaaaa1")
        assertEquals(problem(R.string.songs_not_a_link), model.note)
        model.add("youtu.be/" + BrushingSongs.starters[1].id)
        assertEquals(problem(R.string.songs_already_there), model.note)
        assertTrue(model.state.value.linkIsBad)
        assertTrue(family.calls.isEmpty())
        model.type("a")
        assertNull(model.note)
    }

    @Test
    fun aVideoThatCannotPlayIsNotAdded() = runTest {
        val model = songs()
        for ((check, why) in mapOf(SongCheck.Blocked to R.string.songs_blocked, SongCheck.Missing to R.string.songs_missing)) {
            family.songCheck = check
            model.add("youtu.be/aaaaaaaaaa1")
            runCurrent()
            assertEquals(problem(why), model.note)
            assertEquals("youtu.be/aaaaaaaaaa1", model.state.value.link)
        }
        assertTrue(family.calls.none { it.startsWith("addSong") })
    }

    @Test
    fun withoutYouTubeTheSongIsAddedUnchecked() = runTest {
        family.songCheck = SongCheck.Unknown
        val model = songs()
        model.add("youtu.be/aaaaaaaaaa1")
        runCurrent()
        assertEquals("addSong aaaaaaaaaa1 YouTube video", family.calls.last())
        assertEquals(Note(R.string.songs_added_unchecked), model.note)
    }

    @Test
    fun aSongThatDidNotSaveKeepsItsLink() = runTest {
        val model = songs()
        family.failWith = Reason.Offline
        model.add("youtu.be/aaaaaaaaaa1")
        runCurrent()
        assertEquals(problem(R.string.settings_problem_offline), model.note)
        assertEquals("youtu.be/aaaaaaaaaa1", model.state.value.link)
        assertEquals(3, model.ids.size)
    }

    @Test
    fun removingAndPuttingBack() = runTest {
        val model = songs()
        val first = BrushingSongs.starters.first()
        model.remove(first)
        runCurrent()
        assertFalse(first.id in model.ids)
        assertEquals(Note(R.string.songs_removed, first.title), model.note)
        model.restoreStarters()
        runCurrent()
        assertTrue(first.id in model.ids)
    }

    @Test
    fun aRemovalThatFailedComesBack() = runTest {
        val model = songs()
        family.failWith = Reason.Offline
        model.remove(BrushingSongs.starters.first())
        assertEquals(2, model.ids.size)
        runCurrent()
        assertEquals(3, model.ids.size)
    }

    @Test
    fun oneChangeAtATime() = runTest {
        val model = songs()
        model.setIntro(5)
        model.showVideo(false)
        runCurrent()
        assertEquals(listOf("setSongIntro 5"), family.calls)
    }

    @Test
    fun onlyStarterTitlesAreSplit() {
        assertEquals("Brush Your Teeth" to "Finny The Shark", BrushingSongs.starters[2].titleAndMaker("YouTube"))
        assertEquals("Teeth (Official Video)" to "YouTube", Song("aaaaaaaaaa1", "Teeth (Official Video)").titleAndMaker("YouTube"))
    }
}
