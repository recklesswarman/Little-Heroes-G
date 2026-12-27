package com.littleheroes.core.data

import com.google.firebase.Timestamp
import com.google.firebase.functions.FirebaseFunctionsException.Code
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.LocalTime

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class ParentSessionTest {
    private val chore = ApprovalRequest("r", RequestKind.Chore, "hero_1", "Tidy up", goldPoints = 20, createdAt = START)
    private val bedtime = Bedtime(true, LocalTime.of(20, 0), LocalTime.of(7, 0))

    @Test
    fun `a locked action waits for the PIN and then runs once`() = runTest {
        val setup = Setup(this).apply { serverUnlocksWith1234() }
        val unlock = setup.services.unlock
        val action = async { setup.services.security.setBedtime(bedtime) }
        runCurrent()
        assertTrue(unlock.unlockWanted.value)
        assertEquals(emptyList<String>(), setup.server.actions())

        assertEquals(Reason.WrongSecret, reasonOf { unlock.unlockWithPin("9999") })
        assertTrue(unlock.unlockWanted.value)

        unlock.unlockWithPin("1234")
        action.await()
        assertFalse(unlock.unlockWanted.value)
        assertEquals(START.plusSeconds(1200), unlock.unlockedUntil.value)
        assertEquals(1, setup.server.actions().count { it == "setBedtime" })
    }

    @Test
    fun `several waiting actions share one unlock`() = runTest {
        val setup = Setup(this).apply { serverUnlocksWith1234() }
        val first = async { setup.services.security.setBedtime(bedtime) }
        val second = async { setup.services.security.removePasskey("k") }
        runCurrent()
        setup.services.unlock.unlockWithPin("1234")
        first.await()
        second.await()
        assertEquals(listOf("verifyParentPin", "setBedtime", "removePasskey"), setup.server.actions())
    }

    @Test
    fun `going to the parent side asks again, also while unlocked`() = runTest {
        val setup = Setup(this).unlocked()
        val unlock = setup.services.unlock
        val asked = async { unlock.askForParent(WaitingTask(ParentTask.OpenParentSide)) }
        runCurrent()
        assertTrue(unlock.unlockWanted.value)
        assertFalse(asked.isCompleted)
        unlock.unlockWithPin("1234")
        asked.await()
    }

    @Test
    fun `closing the unlock screen cancels every waiting action`() = runTest {
        val setup = Setup(this)
        val first = async { reasonOf { setup.services.security.setBedtime(bedtime) } }
        val second = async { reasonOf { setup.services.security.removePasskey("k") } }
        runCurrent()
        setup.services.unlock.cancelUnlock()
        assertEquals(Reason.Cancelled, first.await())
        assertEquals(Reason.Cancelled, second.await())
        assertFalse(setup.services.unlock.unlockWanted.value)
        assertEquals(emptyList<String>(), setup.server.actions())
    }

    @Test
    fun `leaving the screen takes the unlock request away`() = runTest {
        val setup = Setup(this)
        val action = launch { setup.services.security.setBedtime(bedtime) }
        runCurrent()
        action.cancel()
        runCurrent()
        assertFalse(setup.services.unlock.unlockWanted.value)
    }

    @Test
    fun `a session the server ended is renewed and the action tried once more`() = runTest {
        var refusals = 1
        val setup = Setup(this).unlocked { if (refusals-- > 0) throw sessionRequired() else emptyMap<String, Any?>() }
        val action = async { setup.services.security.setBedtime(bedtime) }
        runCurrent()
        assertTrue(setup.services.unlock.unlockWanted.value)
        assertNull(setup.services.unlock.unlockedUntil.value)
        setup.services.unlock.unlockWithPin("1234")
        action.await()
        assertEquals(listOf("setBedtime", "verifyParentPin", "setBedtime"), setup.server.actions())
    }

    @Test
    fun `it doesn't ask forever`() = runTest {
        val setup = Setup(this).unlocked { throw sessionRequired() }
        val action = async { reasonOf { setup.services.security.setBedtime(bedtime) } }
        runCurrent()
        setup.services.unlock.unlockWithPin("1234")
        assertEquals(Reason.NotAllowed, action.await())
        assertFalse(setup.services.unlock.unlockWanted.value)
    }

    @Test
    fun `not being a member doesn't ask for the PIN`() = runTest {
        val setup = Setup(this).unlocked { throw refusal(Code.PERMISSION_DENIED, "Caller is not a household member") }
        assertEquals(Reason.NotAllowed, reasonOf { setup.services.security.setBedtime(bedtime) })
        assertFalse(setup.services.unlock.unlockWanted.value)
        assertEquals(listOf("setBedtime"), setup.server.actions())
    }

    @Test
    fun `the session runs out on time`() = runTest {
        val setup = Setup(this).unlocked()
        advanceTimeBy(1_199_000)
        assertNotNull(setup.services.unlock.unlockedUntil.value)
        advanceTimeBy(1_001)
        assertNull(setup.services.unlock.unlockedUntil.value)
    }

    @Test
    fun `lockout and a missing PIN`() = runTest {
        val setup = Setup(this)
        setup.server.answer = { throw refusal(Code.RESOURCE_EXHAUSTED, "Too many wrong PIN attempts; locked for 15 minutes") }
        assertEquals(Reason.TooManyTries, reasonOf { setup.services.unlock.unlockWithPin("1234") })
        setup.server.answer = { mapOf("pinConfigured" to false) }
        assertFalse(setup.services.unlock.isPinSet())
    }

    @Test
    fun `the app starts locked, whatever session the server has`() = runTest {
        val documents = FakeDocuments()
        documents.put("$HOME/parent_sessions/uid_parent", "expiresAt" to Timestamp(START.epochSecond + 300, 0))
        assertNull(Setup(this, documents).services.unlock.unlockedUntil.value)
    }

    @Test
    fun `wrong PINs make this device wait longer each time`() = runTest {
        val setup = Setup(this).apply { serverUnlocksWith1234() }
        suspend fun guess(pin: String = "9753") = try {
            setup.services.unlock.unlockWithPin(pin)
            null
        } catch (e: HeroException) {
            e.reason to e.waitMinutes
        }
        repeat(4) { assertEquals(Reason.WrongSecret to null, guess()) }
        assertEquals(Reason.TooManyTries to 1, guess())
        // Even the right one waits, and closing the app doesn't help.
        assertEquals(Reason.TooManyTries to 1, guess("1234"))
        assertEquals(Reason.TooManyTries, reasonOf { Setup(this, device = setup.device).services.unlock.unlockWithPin("1234") })
        assertEquals(5, setup.server.actions().size)

        advanceTimeBy(60_001)
        assertEquals(Reason.TooManyTries to 5, guess())
        advanceTimeBy(5 * 60_000 + 1)
        assertEquals(Reason.TooManyTries to 15, guess())
        advanceTimeBy(15 * 60_000 + 1)
        assertEquals(Reason.TooManyTries to 15, guess())
        advanceTimeBy(15 * 60_000 + 1)
        assertNull(guess("1234"))
        assertEquals(Reason.WrongSecret to null, guess())
    }

    @Test
    fun `a clock that was set back doesn't make the wait endless`() = runTest {
        val setup = Setup(this).apply { serverUnlocksWith1234() }
        setup.device.wrongPins = WrongPins(5, START.plusSeconds(365 * 24 * 60 * 60L))
        assertEquals(Reason.TooManyTries, reasonOf { setup.services.unlock.unlockWithPin("1234") })
        advanceTimeBy(60_001)
        setup.services.unlock.unlockWithPin("1234")
        assertNotNull(setup.services.unlock.unlockedUntil.value)
    }

    @Test
    fun `the unlock screen can say what is waiting`() = runTest {
        val setup = Setup(this)
        val unlock = setup.services.unlock
        val first = launch { reasonOf { setup.services.inbox.approve(chore, more = 2) } }
        val second = launch { reasonOf { setup.services.security.setBedtime(bedtime) } }
        runCurrent()
        assertEquals(listOf(WaitingTask(ParentTask.Approve, "Tidy up", 2), WaitingTask(ParentTask.SetBedtime)), unlock.waitingTasks.value)
        first.cancel()
        runCurrent()
        assertEquals(listOf(WaitingTask(ParentTask.SetBedtime)), unlock.waitingTasks.value)
        unlock.cancelUnlock()
        second.join()
        assertEquals(emptyList<WaitingTask>(), unlock.waitingTasks.value)
    }

    @Test
    fun `setting the first PIN lets a waiting action carry on`() = runTest {
        val setup = Setup(this)
        setup.server.answer = { call ->
            when (call.action) {
                "getParentPinStatus" -> mapOf("pinConfigured" to false)
                "setParentPin" -> mapOf("updated" to true, "expiresAtMs" to START.plusSeconds(1200).toEpochMilli())
                else -> emptyMap<String, Any?>()
            }
        }
        val action = async { setup.services.security.setBedtime(bedtime) }
        runCurrent()
        assertFalse(setup.services.unlock.isPinSet())
        setup.services.security.setPin("4321")
        assertFalse(setup.services.unlock.unlockWanted.value)
        action.await()
        assertEquals(listOf("setParentPin", "setBedtime"), setup.server.actions().filter { it != "getParentPinStatus" })
    }

    @Test
    fun `replacing a PIN needs the old one first`() = runTest {
        val setup = Setup(this).apply {
            serverUnlocksWith1234 { if (it.action == "getParentPinStatus") mapOf("pinConfigured" to true) else emptyMap<String, Any?>() }
        }
        val refused = async { reasonOf { setup.services.security.setPin("4321") } }
        runCurrent()
        assertTrue(setup.services.unlock.unlockWanted.value)
        setup.services.unlock.cancelUnlock()
        assertEquals(Reason.Cancelled, refused.await())
        assertFalse("setParentPin" in setup.server.actions())

        val changed = async { setup.services.security.setPin("4321") }
        runCurrent()
        setup.services.unlock.unlockWithPin("1234")
        changed.await()
        assertEquals("setParentPin", setup.server.actions().last())
    }

    @Test
    fun `a household without passkeys`() = runTest {
        val setup = Setup(this)
        setup.server.answer = { throw refusal(Code.FAILED_PRECONDITION, "No passkeys registered for this address") }
        assertEquals(Reason.NoLongerThere, reasonOf { setup.services.unlock.passkeyRequestJson() })
        setup.server.answer = { throw refusal(Code.PERMISSION_DENIED, "Passkeys are not allowed in this app") }
        assertEquals(Reason.NotAllowed, reasonOf { setup.services.unlock.passkeyRequestJson() })
    }

    @Test
    fun `passkey unlock`() = runTest {
        val setup = Setup(this)
        setup.server.answer = { call ->
            if (call.action == "passkeyAuthBegin") {
                mapOf("options" to mapOf("challenge" to "abc", "timeout" to 60000, "allowCredentials" to listOf(mapOf("id" to "k"))))
            } else {
                mapOf("unlocked" to true, "expiresAtMs" to START.plusSeconds(1200).toEpochMilli().toDouble())
            }
        }
        val unlock = setup.services.unlock
        assertEquals("""{"challenge":"abc","timeout":60000,"allowCredentials":[{"id":"k"}]}""", unlock.passkeyRequestJson())
        unlock.unlockWithPasskey("""{"id":"k","response":{"signature":"s"}}""")
        assertEquals(START.plusSeconds(1200), unlock.unlockedUntil.value)
        assertEquals(
            mapOf(
                "rpId" to PASSKEY_SITE, "origin" to "android:apk-key-hash:test",
                "response" to mapOf("id" to "k", "response" to mapOf("signature" to "s")), "deviceId" to "dev_this",
            ),
            setup.server.last("passkeyAuthFinish").args,
        )
    }

    @Test
    fun `signing out locks and cancels`() = runTest {
        val setup = Setup(this).unlocked()
        setup.services.account.signOut()
        runCurrent()
        assertNull(setup.services.unlock.unlockedUntil.value)
        assertEquals(1, setup.documents.forgotten)
        assertEquals(Reason.NotAllowed, reasonOf { setup.services.security.setBedtime(bedtime) })
    }
}
