package com.littleheroes.feature.inbox

import androidx.lifecycle.SavedStateHandle
import com.littleheroes.core.data.KidMessage
import com.littleheroes.core.data.Reason
import com.littleheroes.core.testing.FakeVoice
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
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

@OptIn(ExperimentalCoroutinesApi::class)
class MessageViewModelTest {
    private val family = TestFamily()

    @Before
    fun setUp() = Dispatchers.setMain(StandardTestDispatcher())

    @After
    fun tearDown() = Dispatchers.resetMain()

    private fun TestScope.open(saved: SavedStateHandle = SavedStateHandle()): MessageViewModel {
        val model = MessageViewModel(family, saved, FakeVoice().tools, backgroundScope)
        backgroundScope.launch { model.state.collect {} }
        runCurrent()
        return model
    }

    private fun sends() = family.calls.filter { it.startsWith("sendMessage") }

    @Test
    fun aMessageGoesToOneKidAndClearsTheText() = runTest {
        val model = open()
        model.sendTo("hero_2")
        model.write("  Dinner is ready ")
        model.send()
        runCurrent()
        assertEquals(listOf("sendMessage hero_2 Dinner is ready"), sends())
        assertEquals("Otis", (model.state.value.result as SendResult.Sent).kid?.name)
        assertEquals("", model.text)
    }

    @Test
    fun aRetryKeepsItsIdAndTheNextMessageGetsANewOne() = runTest {
        family.fake.failWith = Reason.Offline
        val saved = SavedStateHandle()
        val model = open(saved)
        model.write("Time to brush")
        model.send()
        runCurrent()
        assertEquals(Reason.Offline, (model.state.value.result as SendResult.Failed).reason)
        assertEquals("Time to brush", model.text)

        // Also after Android closed the app in between.
        val reopened = open(saved)
        assertEquals("Time to brush", reopened.text)
        family.fake.failWith = null
        reopened.send()
        runCurrent()
        assertEquals(family.clientIds[0], family.clientIds[1])

        reopened.write("Time to brush")
        reopened.send()
        runCurrent()
        assertNotEquals(family.clientIds[1], family.clientIds[2])
    }

    @Test
    fun aChangedMessageOrKidGetsANewId() = runTest {
        family.fake.failWith = Reason.Offline
        val model = open()
        model.write("Dinner")
        model.send()
        runCurrent()
        model.write("Dinner is ready")
        model.send()
        runCurrent()
        model.sendTo("hero_1")
        model.send()
        runCurrent()
        assertEquals(3, family.clientIds.toSet().size)
    }

    @Test
    fun aSecondTapWhileSendingDoesNothing() = runTest {
        val gate = CompletableDeferred<Unit>()
        family.gate = gate
        val model = open()
        model.write("Dinner is ready")
        model.send()
        model.send()
        runCurrent()
        assertTrue(model.state.value.sending)
        model.write("Something else")
        gate.complete(Unit)
        runCurrent()
        assertEquals(1, sends().size)
        assertEquals("", model.text)
    }

    @Test
    fun bedtimeTellsWhenTheAlertWillShow() = runTest {
        family.alertAt = Instant.parse("2026-12-26T07:00:00Z")
        val model = open()
        model.write("Good night")
        model.send()
        runCurrent()
        assertEquals(SendResult.Sent(null, family.alertAt), model.state.value.result)
    }

    @Test
    fun nothingIsSentWithoutText() = runTest {
        val model = open()
        model.write("   ")
        model.send()
        runCurrent()
        assertEquals(SendResult.NoText, model.state.value.result)
        assertTrue(sends().isEmpty())
    }

    @Test
    fun aKidWhoIsGoneNeverTurnsIntoEveryKid() = runTest {
        val model = open(SavedStateHandle(mapOf("hero" to "hero_gone", "text" to "Hi")))
        model.send()
        runCurrent()
        assertEquals(SendResult.NoKidPicked, model.state.value.result)
        assertTrue(sends().isEmpty())
    }

    @Test
    fun textStopsAtTheServersLimitWithoutHalfAnEmoji() = runTest {
        val model = open()
        model.write("a".repeat(300))
        assertEquals(200, model.text.length)
        model.write("a".repeat(199) + "🎉")
        assertEquals(199, model.text.length)
    }

    @Test
    fun aMessageToEveryKidShowsOnceWithEachAnswer() = runTest {
        val at = Instant.parse("2026-12-25T17:00:00Z")
        family.messageList.value = listOf(
            KidMessage("a_hero_1", "hero_1", "Dinner", true, at, "heart", at),
            KidMessage("a_hero_2", "hero_2", "Dinner", true, at),
            KidMessage("b_hero_2", "hero_2", "Dinner", false, at),
        )
        val recent = open().state.value.recent
        assertEquals(listOf(2, 1), recent.map { it.copies.size })
        assertNull(recent[0].copies[1].reply)
    }
}
