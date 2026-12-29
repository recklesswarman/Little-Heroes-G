package com.littleheroes.feature.inbox

import com.littleheroes.core.data.MissedChore
import com.littleheroes.core.data.MissedReason
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.ApprovalRequest
import com.littleheroes.core.data.Reason
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.flow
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
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant

@OptIn(ExperimentalCoroutinesApi::class)
class InboxViewModelTest {
    private val family = TestFamily()

    @Before
    fun setUp() = Dispatchers.setMain(StandardTestDispatcher())

    @After
    fun tearDown() = Dispatchers.resetMain()

    private fun TestScope.open(queue: DecisionQueue = DecisionQueue(family.inbox, backgroundScope)): InboxViewModel {
        val model = InboxViewModel(family, queue)
        backgroundScope.launch { model.state.collect {} }
        runCurrent()
        return model
    }

    private fun InboxViewModel.shown() = state.value.requests?.map { it.id }
    private fun InboxViewModel.decide(vararg ids: String, approve: Boolean = true) =
        decide(state.value.requests!!.filter { it.id in ids }, approve, UNDO)

    @Test
    fun anApprovalLeavesTheListAtOnceAndIsSentAfterTheWait() = runTest {
        val model = open()
        model.decide("req_1")
        runCurrent()
        assertEquals(listOf("req_2", "req_3"), model.shown())
        advanceTimeBy(UNDO - 1)
        assertTrue(family.answers().isEmpty())
        advanceTimeBy(2)
        assertEquals(listOf("approve req_1"), family.answers())
        assertNull(model.state.value.waiting)
        assertEquals(listOf("req_2", "req_3"), model.shown())
    }

    private val refusedLate = MissedChore(
        "key-late", "hero_1", "Feed the fish", Instant.parse("2026-12-01T16:10:00Z"), MissedReason.Late, coins = 20,
    )

    @Test
    fun aRefusedLateChoreShowsInTheParentsInboxUntilItIsCounted() = runTest {
        family.missedList.value = listOf(refusedLate)
        // The kids' own requests being empty doesn't hide it.
        family.requestList.value = emptyList()
        val model = open()
        assertEquals(listOf(refusedLate), model.state.value.missed)
        model.count(refusedLate)
        model.count(refusedLate)
        runCurrent()
        assertEquals(listOf("countMissed key-late"), family.calls.filter { it.startsWith("countMissed") })
        assertTrue(model.state.value.missed.isEmpty())
    }

    @Test
    fun aCountThatDoesNotArriveStaysAndSaysWhy() = runTest {
        family.missedList.value = listOf(refusedLate)
        family.failing["key-late"] = Reason.Offline
        val model = open()
        model.count(refusedLate)
        runCurrent()
        assertEquals(listOf(refusedLate), model.state.value.missed)
        assertEquals(Reason.Offline, model.state.value.missedProblem?.first)
        assertTrue(model.state.value.answering.isEmpty())
    }

    @Test
    fun undoPutsTheRequestBackAndSendsNothing() = runTest {
        val model = open()
        model.decide("req_1", approve = false)
        advanceTimeBy(UNDO - 1)
        model.undo()
        advanceTimeBy(UNDO * 10)
        assertTrue(family.answers().isEmpty())
        assertEquals(listOf("req_1", "req_2", "req_3"), model.shown())
    }

    @Test
    fun leavingSendsItOnceEvenWhenTheWaitEndsLater() = runTest {
        val model = open()
        model.decide("req_1")
        model.leave()
        model.leave()
        advanceTimeBy(UNDO * 10)
        model.undo()
        runCurrent()
        assertEquals(listOf("approve req_1"), family.answers())
    }

    @Test
    fun aSecondDecisionSendsTheFirstAndCanStillBeUndone() = runTest {
        val model = open()
        model.decide("req_1")
        model.decide("req_2", approve = false)
        runCurrent()
        assertEquals(listOf("approve req_1"), family.answers())
        model.undo()
        advanceTimeBy(UNDO * 10)
        assertEquals(listOf("approve req_1"), family.answers())
        assertEquals(listOf("req_2", "req_3"), model.shown())
    }

    @Test
    fun aFailurePutsTheRequestBackAndSaysWhy() = runTest {
        family.failing["req_1"] = Reason.Refused
        val model = open()
        model.decide("req_1")
        advanceTimeBy(UNDO + 1)
        assertEquals(listOf("req_1", "req_2", "req_3"), model.shown())
        val problem = model.state.value.problem!!
        assertEquals(Reason.Refused, problem.reason)
        assertEquals("The server said no", problem.serverMessage)
        model.dismissProblem()
        runCurrent()
        assertNull(model.state.value.problem)

        family.failing.clear()
        model.decide("req_1")
        advanceTimeBy(UNDO + 1)
        assertEquals(listOf("approve req_1"), family.answers())
    }

    @Test
    fun anAnswerThatCameTooLateIsReportedAndStaysGone() = runTest {
        family.failing["req_1"] = Reason.NoLongerThere
        val model = open()
        model.decide("req_1")
        advanceTimeBy(UNDO + 1)
        assertNull(model.state.value.problem)
        assertEquals(listOf("req_1"), model.state.value.tooLate.map { it.id })
        assertEquals(listOf("req_2", "req_3"), model.shown())
        model.dismissProblem()
        runCurrent()
        assertEquals(emptyList<ApprovalRequest>(), model.state.value.tooLate)
    }

    @Test
    fun approveAllSendsEachOnceAndUndoTakesAllBack() = runTest {
        val model = open()
        model.decide("req_1", "req_2", "req_3")
        runCurrent()
        assertEquals(emptyList<String>(), model.shown())
        model.undo()
        runCurrent()
        assertEquals(3, model.shown()?.size)
        model.decide("req_1", "req_2", "req_3")
        advanceTimeBy(UNDO + 1)
        assertEquals(listOf("approve req_1", "approve req_2", "approve req_3"), family.answers())
    }

    @Test
    fun oneRefusedRequestDoesNotStopTheOthers() = runTest {
        family.failing["req_1"] = Reason.Refused
        val model = open()
        model.decide("req_1", "req_2", "req_3")
        advanceTimeBy(UNDO + 1)
        assertEquals(listOf("approve req_2", "approve req_3"), family.answers())
        assertEquals(listOf("req_1"), model.shown())
    }

    @Test
    fun closingTheUnlockScreenStopsTheRestAndPutsThemBack() = runTest {
        family.failing["req_2"] = Reason.Cancelled
        val model = open()
        model.decide("req_1", "req_2", "req_3")
        advanceTimeBy(UNDO + 1)
        assertEquals(listOf("start req_1", "start req_2"), family.calls.filter { it.startsWith("start") })
        assertEquals(listOf("req_2", "req_3"), model.shown())
        assertEquals(2, model.state.value.problem?.requests?.size)
    }

    @Test
    fun aPageOpenedMidSendDoesNotOfferTheRequestAgain() = runTest {
        val gate = CompletableDeferred<Unit>()
        family.gate = gate
        val queue = DecisionQueue(family.inbox, backgroundScope)
        val first = open(queue)
        val request = first.state.value.requests!!.first()
        first.decide("req_1")
        first.leave()
        runCurrent()

        val second = open(queue)
        assertEquals(listOf("req_2", "req_3"), second.shown())
        second.decide(listOf(request), true, UNDO)
        second.leave()
        gate.complete(Unit)
        runCurrent()
        assertEquals(listOf("approve req_1"), family.answers())
    }

    @Test
    fun theSameChoreSentInAgainShowsUp() = runTest {
        val model = open()
        val request = model.state.value.requests!!.first()
        model.decide("req_1", approve = false)
        advanceTimeBy(UNDO + 1)
        assertFalse("req_1" in model.shown()!!)
        family.requestList.value += request.copy(createdAt = Instant.parse("2026-12-25T19:00:00Z"))
        runCurrent()
        assertTrue("req_1" in model.shown()!!)
    }

    @Test
    fun aListThatCannotLoadSaysWhyAndKeepsTrying() = runTest {
        var tries = 0
        family.requestSource = flow {
            if (tries++ == 0) throw HeroException(Reason.Offline)
            emit(family.requestList.value)
        }
        val model = open()
        assertNull(model.state.value.requests)
        assertEquals(Reason.Offline, model.state.value.trouble)
        advanceTimeBy(5_001)
        assertEquals(3, model.shown()?.size)
        assertNull(model.state.value.trouble)
    }

    @Test
    fun theRequestPageSharesTheListsUndo() = runTest {
        val queue = DecisionQueue(family.inbox, backgroundScope)
        val list = open(queue)
        val page = RequestViewModel(family, queue, "req_1")
        backgroundScope.launch { page.state.collect {} }
        runCurrent()
        val request = page.state.value.request!!
        assertEquals("Tidy the playroom", request.title)

        page.decide(request, approve = true, undoMillis = UNDO)
        runCurrent()
        assertNull(page.state.value.request)
        assertFalse(page.state.value.loading)
        assertEquals(1, list.state.value.waiting?.requests?.size)
        list.undo()
        runCurrent()
        assertEquals(request, page.state.value.request)
    }
}

private const val UNDO = 6_000L
