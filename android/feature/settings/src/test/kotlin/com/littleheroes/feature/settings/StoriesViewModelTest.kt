package com.littleheroes.feature.settings

import com.littleheroes.core.contract.StoryMood
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.StoryProfileChange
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
class StoriesViewModelTest {
    private val family = FakeHeroServices()

    @Before fun setUp() = Dispatchers.setMain(StandardTestDispatcher())
    @After fun tearDown() = Dispatchers.resetMain()

    private fun TestScope.model() = StoriesViewModel(family).also { runCurrent() }
    private val StoriesViewModel.note get() = state.value.note
    private val StoriesViewModel.topics get() = state.value.saved.value!!.family.blockedTopics

    private fun StoriesViewModel.block(topic: String) {
        typeTopic(topic)
        blockTopic()
    }

    private fun StoriesViewModel.suggest(idea: String) {
        typeIdea(idea)
        addIdea()
    }

    @Test
    fun aTopicIsTidiedBeforeItIsBlocked() = runTest {
        val model = model()
        model.block("  Loud   DOGS! ")
        runCurrent()
        assertEquals(listOf("blockTopic loud dogs"), family.calls)
        assertTrue("loud dogs" in model.topics)
        assertEquals("", model.state.value.topic)
    }

    @Test
    fun topicsThatCannotBeAddedSayWhy() = runTest {
        val model = model()
        model.block("!")
        assertEquals(problem(R.string.topics_empty), model.note)
        model.block("Spiders")
        assertEquals(problem(R.string.topics_already_there), model.note)
        model.typeTopic("s")
        assertNull(model.note)
        assertTrue(family.calls.isEmpty())
    }

    @Test
    fun noMoreThanTwentyTopics() = runTest {
        val model = model()
        repeat(15) {
            model.block("topic $it")
            runCurrent()
        }
        assertEquals(20, model.topics.size)
        model.block("one more")
        assertEquals(problem(R.string.topics_full), model.note)
    }

    @Test
    fun aTopicStaysBlockedWhenUnblockingFails() = runTest {
        val model = model()
        family.failWith = Reason.Cancelled
        model.unblock("spiders")
        runCurrent()
        assertTrue("spiders" in model.topics)
        assertEquals(problem(R.string.settings_problem_locked), model.note)
        assertFalse(model.state.value.busy)
    }

    @Test
    fun anIdeaBecomesOneSentence() = runTest {
        val model = model()
        model.suggest("an Owl who bakes bread")
        runCurrent()
        assertEquals(listOf("addIdea An owl who bakes bread."), family.calls)
        model.suggest("3 owls")
        assertEquals(problem(R.string.ideas_shape), model.note)
        model.suggest(" ")
        assertEquals(problem(R.string.ideas_empty), model.note)
    }

    @Test
    fun anIdeaTheServerRefusesStaysToBeChanged() = runTest {
        val model = model()
        family.failWith = Reason.Refused
        model.suggest("a scary cave")
        runCurrent()
        assertEquals(problem(R.string.ideas_refused), model.note)
        assertEquals("a scary cave", model.state.value.idea)
    }

    @Test
    fun aListAnotherPhoneFilledIsCalledFull() =
        assertEquals(problem(R.string.settings_problem_full), HeroException(Reason.Refused, "The idea list is full (10)").toNote())

    @Test
    fun aChangeIsForThePickedKidOnly() = runTest {
        val model = model()
        val otis = model.state.value.saved.value!!.kids[1]
        model.pick(otis)
        assertEquals(otis, model.state.value.kid)
        model.changeProfile(otis, StoryProfileChange(mood = StoryMood.Cozy))
        runCurrent()
        assertEquals(listOf("changeProfile hero_2 [Cozy]"), family.calls)
        assertEquals(StoryMood.Calm, model.state.value.saved.value!!.byKid.getValue("hero_1").profile.mood)
    }

    @Test
    fun nothingChangedMeansNoPin() = runTest {
        val model = model()
        model.changeProfile(model.state.value.kid!!, StoryProfileChange())
        runCurrent()
        assertTrue(family.calls.isEmpty())
    }

    @Test
    fun oneChangeAtATime() = runTest {
        val model = model()
        model.unblock("spiders")
        model.clearLog()
        runCurrent()
        assertEquals(listOf("unblockTopic spiders"), family.calls)
    }
}
