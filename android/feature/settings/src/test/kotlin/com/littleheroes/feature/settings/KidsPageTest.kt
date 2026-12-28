package com.littleheroes.feature.settings

import com.littleheroes.core.data.Reason
import com.littleheroes.core.testing.FakeHeroServices
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class KidsViewModelTest {
    private val services = FakeHeroServices()

    @Before fun setUp() = Dispatchers.setMain(UnconfinedTestDispatcher())

    @After fun tearDown() = Dispatchers.resetMain()

    private fun model() = KidsViewModel(services)

    @Test
    fun aChangeThatWorksSaysSo() {
        val model = model()
        val kid = model.state.value.kids.value!!.first().kid

        model.setBalances(kid, 650, 85, kid.level)

        assertEquals("setBalances hero_1 650 85 ${kid.level}", services.calls.last())
        assertEquals(1, model.state.value.done)
        assertFalse(model.state.value.note!!.isError)
    }

    @Test
    fun aRefusedChangeKeepsTheKidAndSaysWhy() {
        val model = model()
        val kid = model.state.value.kids.value!!.first().kid
        services.failWith = Reason.Offline

        model.removeKid(kid)

        assertEquals(0, model.state.value.done)
        assertTrue(model.state.value.note!!.isError)
        assertEquals(2, model.state.value.kids.value!!.size)
    }

    @Test
    fun aBadAddressNeverReachesTheServer() {
        val model = model()

        model.addParent("not an address", "Sam")

        assertTrue(services.calls.none { it.startsWith("addParent") })
        assertTrue(model.state.value.note!!.isError)

        model.addParent("sam@example.com", "Sam")

        assertEquals("addParent sam@example.com", services.calls.last())
        assertEquals(2, model.state.value.household.value!!.parents.size)
    }
}
