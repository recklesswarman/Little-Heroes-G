package com.littleheroes.widget.window

import android.content.Context
import android.content.SharedPreferences
import com.littleheroes.core.data.Account
import com.littleheroes.core.data.ApprovalRequest
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.InboxRepository
import com.littleheroes.core.data.Kid
import com.littleheroes.core.data.ParentTask
import com.littleheroes.core.data.ParentUnlock
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.RequestKind
import com.littleheroes.core.data.WaitingTask
import com.littleheroes.core.testing.FakeHeroServices
import com.littleheroes.widget.ParentNews
import com.littleheroes.widget.RequestNews
import com.littleheroes.widget.WidgetNews
import com.littleheroes.widget.WidgetStore
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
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
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import java.time.Instant

/** The fakes' flows can all be changed; their types don't say so. */
internal var <T> Flow<T>.now: T
    get() = (this as MutableStateFlow<T>).value
    set(value) {
        (this as MutableStateFlow<T>).value = value
    }

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class WindowModelsTest {
    private val fake = FakeHeroServices()
    private val store = WidgetStore(preferences())
    private var refreshed = 0

    private fun preferences(): SharedPreferences = RuntimeEnvironment.getApplication().getSharedPreferences("test", Context.MODE_PRIVATE)

    /** The fakes with an inbox that can wait, fail for one request, or want the PIN as the real one does. */
    private inner class Family(private val gate: CompletableDeferred<Unit>? = null, private val wantsPin: Boolean = false, private val failsFor: Map<String, Reason> = emptyMap(), private val hasPin: Boolean = true) :
        HeroServices by fake {
        val sentIds = mutableListOf<String>()
        override val unlock: ParentUnlock = object : ParentUnlock by fake.unlock {
            override suspend fun isPinSet() = hasPin
        }
        override val inbox: InboxRepository = object : InboxRepository by fake.inbox {
            override suspend fun approve(request: ApprovalRequest, more: Int) = answer(request) { fake.inbox.approve(request, more) }
            override suspend fun reject(request: ApprovalRequest, more: Int) = answer(request) { fake.inbox.reject(request, more) }
            private suspend fun answer(request: ApprovalRequest, then: suspend () -> Unit) {
                gate?.await()
                failsFor[request.id]?.let { throw HeroException(it) }
                if (wantsPin) fake.unlock.askForParent(WaitingTask(ParentTask.Reject, request.title))
                then()
            }
            override suspend fun sendMessage(heroId: String?, text: String, clientId: String): Instant? {
                sentIds += clientId
                if (fake.unlock.unlockedUntil.value == null) fake.unlock.askForParent(WaitingTask(ParentTask.SendMessage))
                return fake.inbox.sendMessage(heroId, text, clientId)
            }
        }
    }

    @Before
    fun parentsPhone() {
        Dispatchers.setMain(StandardTestDispatcher())
        store.change { WidgetNews(family = "f", isParentDevice = true, parent = ParentNews(listOf("req_1", "req_2", "req_3").map { RequestNews(it, it, null, 1) }, 0)) }
    }

    @After
    fun tidyUp() = Dispatchers.resetMain()

    /** On the same clock as the windows' own work. */
    private fun test(body: suspend TestScope.() -> Unit) = runTest(testBody = body)

    private fun TestScope.opens(ask: WidgetAsk, services: HeroServices = Family()) =
        AnswerModel(services, store, ask) { refreshed++ }.also { advanceUntilIdle() }

    private fun AnswerModel.enter(pin: String) = pin.forEach(::type)

    private fun answers() = fake.calls.filter { it.startsWith("approve ") || it.startsWith("reject ") }
    private fun waitingOnWidget() = store.news.value.parent!!.requests.map { it.id }

    @Test
    fun `approving asks for the PIN, also when the app is unlocked, and locks again`() = test {
        fake.unlock.unlockedUntil.now = fake.now.plusSeconds(600)
        val model = opens(WidgetAsk.Approve("req_2"))
        assertEquals(listOf("Make the bed" to "Otis"), model.lines.map { it.request.title to it.kid })
        model.answer()
        advanceUntilIdle()
        assertEquals("not without the PIN", emptyList<String>(), answers())
        model.enter("1234")
        model.answer()
        advanceUntilIdle()
        assertEquals(Step.Finished, model.step)
        assertEquals(listOf("cancelUnlock", "lock", "unlockWithPin", "approve req_2", "lock"), fake.calls)
        assertNull(fake.unlock.unlockedUntil.value)
        assertEquals(listOf("req_1", "req_3"), waitingOnWidget())
        assertEquals(1, refreshed)
    }

    @Test
    fun `a wrong PIN changes nothing and can be typed again`() = test {
        val model = opens(WidgetAsk.Approve("req_1"))
        model.enter("9999")
        model.answer()
        advanceUntilIdle()
        assertEquals(Step.Ask, model.step)
        assertEquals(Trouble(Reason.WrongSecret), model.trouble)
        assertEquals("", model.pin)
        assertEquals(emptyList<String>(), answers())
        assertEquals(3, waitingOnWidget().size)
        model.enter("1234")
        assertNull(model.trouble)
        model.answer()
        advanceUntilIdle()
        assertEquals(listOf("approve req_1"), answers())
    }

    @Test
    fun `reject never asks for the PIN`() = test {
        val model = opens(WidgetAsk.Reject("req_3"))
        assertFalse(model.needsPin)
        assertTrue(model.canAnswer)
        model.answer()
        advanceUntilIdle()
        assertEquals(listOf("reject req_3"), fake.calls)
        assertEquals(Step.Finished, model.step)
    }

    @Test
    fun `a kid's device can't answer, whatever the widget said`() = test {
        store.change { it.copy(isParentDevice = false) }
        assertEquals(Step.NotAllowed, opens(WidgetAsk.Reject("req_1")).step)
        store.change { it.copy(isParentDevice = true) }
        fake.account.account.now = Account.Ready("TESTFAM", "uid_tablet", null, isParent = false)
        assertEquals(Step.NotAllowed, opens(WidgetAsk.Reject("req_1")).step)
        fake.account.account.now = Account.SignedOut
        assertEquals(Step.NotAllowed, opens(WidgetAsk.Approve("req_1")).step)
        assertEquals(emptyList<String>(), answers())
    }

    @Test
    fun `a phone that went to a kid while the window was open answers nothing`() = test {
        val model = opens(WidgetAsk.Reject("req_1"))
        store.change { it.copy(isParentDevice = false) }
        model.answer()
        advanceUntilIdle()
        assertEquals(Step.NotAllowed, model.step)
        assertEquals(emptyList<String>(), answers())
    }

    @Test
    fun `two taps on Approve answer once`() = test {
        val gate = CompletableDeferred<Unit>()
        val model = opens(WidgetAsk.Approve("req_1"), Family(gate))
        model.enter("1234")
        model.answer()
        model.answer()
        runCurrent()
        assertTrue(model.busy)
        model.answer()
        gate.complete(Unit)
        advanceUntilIdle()
        model.answer()
        advanceUntilIdle()
        assertEquals(listOf("approve req_1"), answers())
    }

    @Test
    fun `approve all covers only what it showed`() = test {
        val model = opens(WidgetAsk.ApproveAll)
        assertEquals(3, model.lines.size)
        fake.inbox.requests.now += ApprovalRequest("req_new", RequestKind.Reward, "hero_1", "New bike", 9_000, createdAt = fake.now)
        model.enter("1234")
        model.answer()
        advanceUntilIdle()
        assertEquals(listOf("approve req_1", "approve req_2", "approve req_3"), answers())
        assertEquals(listOf("req_new"), fake.inbox.requests.now.map { it.id })
        assertEquals(3, model.done)
        assertEquals(1, fake.calls.count { it == "unlockWithPin" })
    }

    @Test
    fun `a connection that breaks halfway says how many went through`() = test {
        val model = opens(WidgetAsk.ApproveAll, Family(failsFor = mapOf("req_2" to Reason.Offline)))
        model.enter("1234")
        model.answer()
        advanceUntilIdle()
        assertEquals(Step.NoConnection, model.step)
        assertEquals(1, model.done)
        assertEquals(listOf("req_2", "req_3"), model.lines.map { it.request.id })
        assertEquals(listOf("req_2", "req_3"), waitingOnWidget())
    }

    @Test
    fun `without internet nothing changes, and the question can be asked again`() = test {
        fake.homeScreen.online.value = false
        val model = opens(WidgetAsk.Approve("req_1"))
        assertEquals(Step.NoConnection, model.step)
        assertEquals(1, model.lines.size)
        model.tryAgain()
        assertEquals(Step.Ask, model.step)
        fake.failWith = Reason.Offline
        model.enter("1234")
        model.answer()
        advanceUntilIdle()
        assertEquals(Step.NoConnection, model.step)
        assertEquals(0, model.done)
        assertEquals("", model.pin)
        assertEquals(3, waitingOnWidget().size)
    }

    @Test
    fun `a request that was answered elsewhere says so`() = test {
        assertEquals(Step.Gone, opens(WidgetAsk.Reject("req_9")).step)
        val model = opens(WidgetAsk.Approve("req_1"), Family(failsFor = mapOf("req_1" to Reason.NoLongerThere)))
        model.enter("1234")
        model.answer()
        advanceUntilIdle()
        assertEquals(Step.Gone, model.step)
        assertEquals(emptyList<String>(), answers())
        assertEquals("and it leaves the widget", listOf("req_2", "req_3"), waitingOnWidget())
    }

    @Test
    fun `an answer that suddenly wants the PIN ends instead of waiting`() = test {
        val model = opens(WidgetAsk.Reject("req_1"), Family(wantsPin = true))
        model.answer()
        advanceUntilIdle()
        assertFalse(model.busy)
        assertEquals(Trouble(Reason.Cancelled), model.trouble)
        assertEquals(emptyList<String>(), answers())
        assertFalse(fake.unlock.unlockWanted.value)
    }

    @Test
    fun `a family without a PIN chooses one in the app`() = test {
        assertEquals(Step.NoPin, opens(WidgetAsk.ApproveAll, Family(hasPin = false)).step)
        assertEquals(Step.Ask, opens(WidgetAsk.Reject("req_1"), Family(hasPin = false)).step)
    }

    private fun TestScope.writes(services: HeroServices = Family()) = MessageModel(services, store).also { advanceUntilIdle() }

    @Test
    fun `a message goes at once while the app is unlocked`() = test {
        fake.unlock.unlockedUntil.now = fake.now.plusSeconds(600)
        val model = writes()
        assertFalse(model.canSend)
        model.sendTo("hero_2")
        model.write("Time to brush")
        model.send()
        model.send()
        advanceUntilIdle()
        assertEquals(listOf("sendMessage hero_2 Time to brush"), fake.calls)
        assertEquals(Step.Finished, model.step)
        assertTrue("as it was", fake.unlock.unlockedUntil.value != null)
    }

    @Test
    fun `a locked app asks for the PIN first and is locked afterwards`() = test {
        val model = writes()
        model.write("Dinner is ready")
        model.send()
        advanceUntilIdle()
        assertTrue(model.asksPin)
        "9999".forEach(model::type)
        model.unlock()
        advanceUntilIdle()
        assertEquals(Trouble(Reason.WrongSecret), model.trouble)
        assertTrue(model.asksPin)
        "1234".forEach(model::type)
        model.unlock()
        advanceUntilIdle()
        assertEquals(Step.Finished, model.step)
        assertTrue("sendMessage all Dinner is ready" in fake.calls)
        assertNull(fake.unlock.unlockedUntil.value)
    }

    @Test
    fun `going back from the PIN sends nothing and keeps the words`() = test {
        val model = writes()
        model.write("Come downstairs")
        model.send()
        advanceUntilIdle()
        model.backToMessage()
        advanceUntilIdle()
        assertFalse(model.asksPin)
        assertFalse(model.sending)
        assertNull(model.trouble)
        assertEquals("Come downstairs", model.text)
        assertTrue(fake.calls.none { it.startsWith("sendMessage") })
    }

    @Test
    fun `trying again keeps the message's ID, and another message gets its own`() = test {
        fake.unlock.unlockedUntil.now = fake.now.plusSeconds(600)
        val family = Family()
        val model = writes(family)
        fake.failWith = Reason.Offline
        model.write("x".repeat(250))
        assertEquals(MAX_MESSAGE, model.text.length)
        model.send()
        advanceUntilIdle()
        assertEquals(Trouble(Reason.Offline), model.trouble)
        model.send()
        advanceUntilIdle()
        model.write("Another one")
        model.send()
        advanceUntilIdle()
        assertEquals(family.sentIds[0], family.sentIds[1])
        assertEquals(2, family.sentIds.toSet().size)
    }

    @Test
    fun `a kid's device can't write as a parent`() = test {
        store.change { it.copy(isParentDevice = false) }
        assertEquals(Step.NotAllowed, writes().step)
    }

    @Test
    fun `a new widget asks which kid it is for`() = test {
        store.change { it.copy(chosen = mapOf(4 to "hero_1")) }
        val model = KidPickModel(fake, store, 7)
        advanceUntilIdle()
        assertEquals(KidPickModel.State.Pick(fake.family.kids.now), model.state)
        model.pick("hero_2")
        advanceUntilIdle()
        assertEquals(KidPickModel.State.Picked, model.state)
        assertEquals(mapOf(4 to "hero_1", 7 to "hero_2"), store.news.value.chosen)
    }

    @Test
    fun `an only kid is picked without asking, once the family is known`() = test {
        fake.family.kids.now = listOf(Kid("hero_1", "Juniper"))
        store.change { WidgetNews() }
        val model = KidPickModel(fake, store, 7)
        advanceUntilIdle()
        assertEquals(KidPickModel.State.Loading, model.state)
        store.change { it.copy(family = "f") }
        advanceUntilIdle()
        assertEquals(KidPickModel.State.Picked, model.state)
        assertEquals(mapOf(7 to "hero_1"), store.news.value.chosen)
    }

    @Test
    fun `signed out there is no kid to pick`() = test {
        fake.account.account.now = Account.SignedOut
        val model = KidPickModel(fake, store, 7)
        advanceUntilIdle()
        assertEquals(KidPickModel.State.SignedOut, model.state)
        model.pick("hero_1")
        assertEquals(emptyMap<Int, String>(), store.news.value.chosen)
    }
}
