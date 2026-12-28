package com.littleheroes.core.data

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import kotlin.time.Duration.Companion.minutes

@OptIn(ExperimentalCoroutinesApi::class)
class SwitchesTest {
    private class FakeValues(var onServer: Pair<Long, String> = 1L to "") : RemoteValues {
        val updates = MutableSharedFlow<Unit>()
        var offline = false
        var listenFailures = 0
        private var arrived = 1L to ""
        private var active = 1L to ""

        override val changes = flow {
            if (listenFailures-- > 0) throw IOException("closed")
            updates.collect {
                arrived = onServer
                emit(Unit)
            }
        }

        fun keptFromLastTime(values: Pair<Long, String>) {
            arrived = values
        }

        override suspend fun setDefaults() = Unit
        override suspend fun activate() {
            active = arrived
        }

        override suspend fun fetch(now: Boolean) {
            if (offline) throw IOException("offline")
            arrived = onServer
        }

        override fun long(key: String) = active.first.also { assertEquals(HouseholdSwitches.OLDEST_VERSION, key) }
        override fun text(key: String) = active.second.also { assertEquals(HouseholdSwitches.RESTING_AREAS, key) }
    }

    @Test
    fun readsTheServersValuesAtTheStart() = runTest {
        val switches = HouseholdSwitches(FakeValues(4L to " Arcade, stories,,"), backgroundScope)
        runCurrent()
        assertEquals(Switches(oldestVersion = 4, restingAreas = setOf("arcade", "stories")), switches.switches.value)
    }

    @Test
    fun offlineItKeepsWhatArrivedLastTime() = runTest {
        val values = FakeValues().apply {
            offline = true
            keptFromLastTime(2L to "map")
        }
        val switches = HouseholdSwitches(values, backgroundScope)
        runCurrent()
        assertEquals(Switches(2, setOf("map")), switches.switches.value)
        assertFalse(switches.refresh())
        assertEquals(Switches(2, setOf("map")), switches.switches.value)
    }

    @Test
    fun followsAChangeWhileTheAppIsOpen() = runTest {
        val values = FakeValues().apply { listenFailures = 1 }
        val switches = HouseholdSwitches(values, backgroundScope)
        runCurrent()
        // It listens again after a lost connection.
        advanceTimeBy(31.minutes)
        values.onServer = 1L to "shop"
        values.updates.emit(Unit)
        runCurrent()
        assertEquals(setOf("shop"), switches.switches.value.restingAreas)

        values.onServer = 1L to ""
        assertTrue(switches.refresh())
        assertEquals(Switches(), switches.switches.value)
    }
}
