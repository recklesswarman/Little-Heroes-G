package com.littleheroes.feature.inbox

import androidx.lifecycle.SavedStateHandle
import com.littleheroes.core.data.HeroMessage
import com.littleheroes.core.data.MAX_VOICE_SECONDS
import com.littleheroes.core.data.Reason
import com.littleheroes.core.testing.FakeVoice
import com.littleheroes.core.voice.VoiceProblem
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class VoiceMessageTest {
    private val family = TestFamily()
    private val device = FakeVoice()
    private val spoken = HeroMessage("k1", "hero_1", "Voice message", family.fake.now.minusSeconds(60), voiceSeconds = 9, isNew = true)
    private val written = HeroMessage("k2", "hero_2", "Can we have pancakes?", family.fake.now.minusSeconds(90), isNew = true)

    @Before
    fun setUp() = Dispatchers.setMain(StandardTestDispatcher())

    @After
    fun tearDown() = Dispatchers.resetMain()

    private fun TestScope.open(): MessageViewModel {
        val model = MessageViewModel(family, SavedStateHandle(), device.tools, backgroundScope)
        backgroundScope.launch { model.state.collect {} }
        runCurrent()
        return model
    }

    private fun TestScope.record(model: MessageViewModel, seconds: Int) {
        model.voice.record()
        advanceTimeBy(seconds * 1000L)
        runCurrent()
        model.voice.finish()
    }

    @Test
    fun aRecordingStopsByItselfAfterThirtySeconds() = runTest {
        val model = open()
        model.voice.record()
        runCurrent()
        assertTrue(device.isOn)
        advanceTimeBy((MAX_VOICE_SECONDS + 5) * 1000L)
        assertFalse(device.isOn)
        assertEquals(MAX_VOICE_SECONDS, model.voice.state.value.note?.seconds)
        model.voice.drop()
    }

    @Test
    fun aVoiceMessageThatDidNotGoOutStaysAndIsSentOnce() = runTest {
        val model = open()
        model.sendTo("hero_2")
        model.write("Half a sentence")
        record(model, 12)
        assertEquals(12, model.voice.state.value.note?.seconds)
        family.fake.failWith = Reason.Offline
        model.send()
        runCurrent()
        assertEquals(Reason.Offline, (model.state.value.result as SendResult.Failed).reason)
        assertNotNull(model.voice.state.value.note)
        family.fake.failWith = null
        model.send()
        runCurrent()
        assertEquals(family.clientIds[0], family.clientIds[1])
        assertEquals("sendVoice hero_2 40", family.calls.last())
        assertNull(model.voice.state.value.note)
        // What was being written is another message.
        assertEquals("Half a sentence", model.text)
    }

    @Test
    fun leavingTurnsTheMicrophoneOffAndKeepsWhatWasSaid() = runTest {
        val model = open()
        model.voice.record()
        advanceTimeBy(4_000)
        runCurrent()
        model.leave()
        assertFalse(device.isOn)
        assertEquals(4, model.voice.state.value.note?.seconds)
    }

    @Test
    fun aWrittenMessageIsReadByOpeningThePageAndASpokenOneByHearingIt() = runTest {
        family.fromKidsList.value = listOf(spoken, written)
        family.messageList.update { all -> all.map { it.copy(isReplyNew = true) } }
        val model = open()
        backgroundScope.launch { model.readWhatIsOpen() }
        runCurrent()
        assertEquals(listOf("markSeen k2 m1"), family.calls)
        // The parent can still see what is new.
        assertEquals(listOf(true, true), model.state.value.fromKids.map { it.isNew })

        model.hear(spoken)
        runCurrent()
        assertEquals(listOf("recording k1", "markSeen k1"), family.calls.drop(1))
        assertTrue(device.isPlaying)
        assertEquals("k1", model.voice.state.value.playing)
        model.voice.record()
        runCurrent()
        assertFalse(device.isPlaying)
        model.voice.drop()
    }

    @Test
    fun aMarkThatDoesNotArriveIsTriedOnceForEachOpening() = runTest {
        family.fromKidsList.value = listOf(written)
        family.marksArrive = false
        val model = open()
        repeat(2) { opening ->
            val page = backgroundScope.launch { model.readWhatIsOpen() }
            advanceTimeBy(60_000)
            assertEquals(List(opening + 1) { "lost markSeen" }, family.calls)
            page.cancel()
        }
    }

    @Test
    fun aMessageThatCannotBePlayedStaysNew() = runTest {
        family.fromKidsList.value = listOf(spoken)
        device.canPlay = false
        val model = open()
        model.hear(spoken)
        runCurrent()
        assertEquals(VoiceProblem.NotLoaded, model.voice.state.value.problem)
        assertTrue(family.calls.none { it.startsWith("markSeen") })
    }

    @Test
    fun theInboxCountsWhatThisParentHasNotSeen() = runTest {
        family.fromKidsList.value = listOf(spoken, written, written.copy(id = "k3", isNew = false))
        family.messageList.update { all -> all.map { it.copy(isReplyNew = true) } }
        val model = InboxViewModel(family, DecisionQueue(family.inbox, backgroundScope))
        backgroundScope.launch { model.state.collect {} }
        runCurrent()
        assertEquals(3, model.state.value.newMessages)
        family.inbox.markSeen(listOf("k1", "k2", "m1"))
        runCurrent()
        assertEquals(0, model.state.value.newMessages)
    }
}
