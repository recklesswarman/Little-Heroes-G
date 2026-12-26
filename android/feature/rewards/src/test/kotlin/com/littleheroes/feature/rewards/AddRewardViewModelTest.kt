package com.littleheroes.feature.rewards

import androidx.lifecycle.SavedStateHandle
import com.littleheroes.core.data.Reason
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class AddRewardViewModelTest {
    private val main = StandardTestDispatcher()
    private val services = SlowRewards()

    @Before
    fun setUp() = Dispatchers.setMain(main)

    @After
    fun tearDown() = Dispatchers.resetMain()

    private fun TestScope.open(savedState: SavedStateHandle = SavedStateHandle()): AddRewardViewModel {
        val form = AddRewardViewModel(services, savedState)
        backgroundScope.launch { form.state.collect {} }
        runCurrent()
        return form
    }

    @Test
    fun fieldsAreCheckedBeforeAdding() = runTest(main) {
        val form = open()
        form.edit { it.copy(name = "  ", price = "0") }
        assertFalse(form.add())
        runCurrent()
        assertTrue(form.state.value.showChecks)
        assertTrue(form.state.value.draft.nameIsMissing)
        assertTrue(form.state.value.draft.priceIsWrong)
        assertFalse(Draft(name = "x".repeat(MAX_NAME + 1)).isRight)
        assertFalse(Draft(name = "x", description = "x".repeat(MAX_DESCRIPTION + 1)).isRight)
        assertEquals(emptyList<String>(), services.saves)
    }

    @Test
    fun aDoubleTapAddsItOnce() = runTest(main) {
        val form = open()
        val gate = CompletableDeferred<Unit>().also { services.gate = it }
        form.edit { it.copy(name = " Zoo day ", price = "90", category = RewardCategory.Outing, icon = "park") }
        form.chooseKid("hero_2")
        form.add()
        form.add()
        runCurrent()
        assertTrue(form.state.value.saving)
        gate.complete(Unit)
        runCurrent()
        form.add()
        runCurrent()
        assertEquals(listOf("add Zoo day 90 Outing park [hero_2]"), services.saves)
        assertEquals("Zoo day", form.state.value.addedName)
    }

    @Test
    fun aFailedSaveKeepsWhatWasTyped() = runTest(main) {
        val form = open()
        form.edit { it.copy(name = "Zoo day") }
        services.failWith = Reason.Offline
        form.add()
        runCurrent()
        assertEquals("Zoo day", form.state.value.draft.name)
        assertEquals(Reason.Offline, form.state.value.problem?.reason)

        services.failWith = null
        form.add()
        runCurrent()
        assertEquals(1, services.saves.size)
    }

    @Test
    fun pickingEveryKidMeansAllKids() = runTest(main) {
        val form = open()
        form.chooseKid("hero_1")
        runCurrent()
        assertEquals(setOf("hero_1"), form.state.value.draft.heroIds)
        form.chooseKid("hero_2")
        runCurrent()
        assertEquals(emptySet<String>(), form.state.value.draft.heroIds)
        form.chooseKid("hero_1")
        form.chooseKid("hero_1")
        runCurrent()
        assertEquals(emptySet<String>(), form.state.value.draft.heroIds)
    }

    @Test
    fun theFormSurvivesAndroidClosingTheApp() = runTest(main) {
        val savedState = SavedStateHandle()
        open(savedState).edit { it.copy(name = "Zoo day", heroIds = setOf("hero_1")) }
        assertEquals("Zoo day", open(savedState).state.value.draft.name)
    }

    @Test
    fun theNextVisitStartsEmpty() = runTest(main) {
        val form = open()
        form.edit { it.copy(name = "Zoo day") }
        form.add()
        runCurrent()
        form.reset()
        runCurrent()
        assertEquals(AddRewardUiState(kids = form.state.value.kids), form.state.value)
    }

    @Test
    fun everyTryOfOneFormHasTheSameIdAndTheNextFormAnother() = runTest(main) {
        val savedState = SavedStateHandle()
        val form = open(savedState)
        form.edit { it.copy(name = "Zoo day") }
        services.failWith = Reason.Offline
        form.add()
        runCurrent()
        val reopened = open(savedState)
        services.failWith = null
        reopened.add()
        runCurrent()
        reopened.reset()
        reopened.edit { it.copy(name = "Zoo day") }
        reopened.add()
        runCurrent()
        val (first, retry, next) = services.clientIds
        assertNotNull(first)
        assertEquals(first, retry)
        assertNotEquals(first, next)
    }
}
