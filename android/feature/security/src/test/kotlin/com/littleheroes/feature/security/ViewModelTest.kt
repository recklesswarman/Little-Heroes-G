package com.littleheroes.feature.security

import android.content.Context
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialNoCreateOptionException
import androidx.credentials.exceptions.CreateCredentialUnknownException
import androidx.credentials.exceptions.domerrors.InvalidStateError
import androidx.credentials.exceptions.domerrors.SecurityError
import androidx.credentials.exceptions.publickeycredential.CreatePublicKeyCredentialDomException
import com.littleheroes.core.data.Bedtime
import com.littleheroes.core.data.Passkey
import com.littleheroes.core.data.Reason
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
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
import org.robolectric.annotation.Config
import java.time.Instant
import java.time.LocalTime

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ViewModelTest {
    private val family = TestFamily()
    private val calls get() = family.fake.calls
    private val phone = FakePasskeys()
    private val context: Context get() = RuntimeEnvironment.getApplication()

    @Before fun setUp() = Dispatchers.setMain(StandardTestDispatcher())
    @After fun tearDown() = Dispatchers.resetMain()

    private fun TestScope.security() = SecurityViewModel(family, phone).also { runCurrent() }
    private fun TestScope.bedtime() = BedtimeViewModel(family).also { runCurrent() }
    private fun TestScope.pair() = PairViewModel(family) { family.time }.also { runCurrent() }

    // Fingerprint unlock

    @Test
    fun aNewPasskeyIsRememberedAsThisPhones() = runTest {
        val model = security()
        model.turnFingerprintOn(context)
        assertTrue(model.state.value.fingerprintBusy)
        advanceUntilIdle()
        assertTrue(model.state.value.fingerprintOn)
        assertEquals("key_1", phone.here)
        assertTrue("addPasskey OnePlus 13" in calls)
        assertTrue(security().state.value.fingerprintOn)
    }

    @Test
    fun closingAndroidsSheetIsNotAProblem() = runTest {
        phone.made = null
        val model = security()
        model.turnFingerprintOn(context)
        advanceUntilIdle()
        assertNull(model.state.value.note)
        assertFalse(model.state.value.fingerprintOn)
        assertFalse(model.state.value.fingerprintBusy)
        assertFalse(calls.any { it.startsWith("addPasskey") })
    }

    @Test
    fun aRefusalSaysItIsNotAvailableYet() = runTest {
        val model = security()
        phone.problem = PasskeyProblem.Refused
        model.turnFingerprintOn(context)
        advanceUntilIdle()
        assertEquals(R.string.security_fingerprint_not_yet, model.state.value.note?.text)

        phone.problem = null
        for (reason in listOf(Reason.NotAllowed, Reason.Refused)) {
            family.failAdding = reason
            model.turnFingerprintOn(context)
            advanceUntilIdle()
            assertEquals(R.string.security_fingerprint_not_yet, model.state.value.note?.text)
            assertNull(phone.here)
        }
        family.failAdding = Reason.Offline
        model.turnFingerprintOn(context)
        advanceUntilIdle()
        assertEquals(R.string.security_problem_offline, model.state.value.note?.text)
    }

    @Test
    fun aPasskeyFromBeforeIsUsedInsteadOfANewOne() = runTest {
        val model = security()
        family.existing = listOf(Passkey("old", "Chrome", null), Passkey("other", "Old phone", null))
        phone.problem = PasskeyProblem.AlreadyHere
        phone.used = PhonePasskey("old", "{}")
        model.turnFingerprintOn(context)
        advanceUntilIdle()
        assertTrue(model.state.value.fingerprintOn)
        assertNull(model.state.value.note)
        assertEquals("old", phone.here)
        assertEquals(listOf("other"), model.state.value.otherPasskeys.map { it.id })
        assertTrue("unlockWithPasskey" in calls)
        assertFalse(calls.any { it.startsWith("addPasskey") })
    }

    @Test
    fun aPasskeyFromBeforeThatCannotBeUsedIsListedSoItCanBeRemoved() = runTest {
        val model = security()
        family.existing = listOf(Passkey("old", "Chrome", null))
        phone.problem = PasskeyProblem.AlreadyHere
        for (used in listOf(null, PhonePasskey("someone_elses", "{}"))) {
            phone.used = used
            model.turnFingerprintOn(context)
            advanceUntilIdle()
            assertFalse(model.state.value.fingerprintOn)
            assertEquals(R.string.security_fingerprint_already, model.state.value.note?.text)
            assertEquals(listOf("old"), model.state.value.otherPasskeys.map { it.id })
            assertNull(phone.here)
        }
        assertFalse("unlockWithPasskey" in calls)
    }

    @Test
    fun turningItOffRemovesOnlyThisPhonesPasskey() = runTest {
        family.existing = listOf(Passkey("mine", "OnePlus 13", null), Passkey("other", "Old phone", null))
        phone.here = "mine"
        val model = security()
        assertEquals(listOf("other"), model.state.value.otherPasskeys.map { it.id })
        model.askFingerprintOff()
        model.answerYes()
        advanceUntilIdle()
        assertEquals(listOf("removePasskey mine"), calls.filter { it.startsWith("removePasskey") })
        assertFalse(model.state.value.fingerprintOn)
        assertNull(phone.here)
        assertEquals(listOf("other"), model.state.value.otherPasskeys.map { it.id })
    }

    @Test
    fun turningItOffAsksFirst() = runTest {
        family.existing = listOf(Passkey("mine", "OnePlus 13", null))
        phone.here = "mine"
        val model = security()
        model.askFingerprintOff()
        assertEquals(Question.FingerprintOff, model.state.value.asking)
        model.answerNo()
        advanceUntilIdle()
        assertEquals(emptyList<String>(), calls.filter { it.startsWith("removePasskey") })
        assertTrue(model.state.value.fingerprintOn)
        assertEquals("mine", phone.here)
    }

    @Test
    fun aFailedRemovalKeepsItOnAndShowsTheServersReason() = runTest {
        family.existing = listOf(Passkey("mine", "OnePlus 13", null))
        phone.here = "mine"
        val model = security()
        family.fake.failWith = Reason.Refused
        model.askFingerprintOff()
        model.answerYes()
        advanceUntilIdle()
        assertTrue(model.state.value.fingerprintOn)
        assertEquals("mine", phone.here)
        assertEquals("The server said no", model.state.value.note?.serverText)
    }

    @Test
    fun aPasskeyRemovedElsewhereShowsAsOff() = runTest {
        phone.here = "gone"
        assertFalse(security().state.value.fingerprintOn)
    }

    @Test
    fun androidsAnswersAreToldApart() {
        assertNull(problemOf(CreateCredentialCancellationException()))
        assertEquals(PasskeyProblem.NoPlaceToSave, problemOf(CreateCredentialNoCreateOptionException()))
        assertEquals(PasskeyProblem.AlreadyHere, problemOf(CreatePublicKeyCredentialDomException(InvalidStateError())))
        assertEquals(PasskeyProblem.Refused, problemOf(CreatePublicKeyCredentialDomException(SecurityError())))
        assertEquals(PasskeyProblem.Refused, problemOf(CreateCredentialUnknownException()))
    }

    @Test
    fun theRealPhoneKeepsItsPasskeyIdOutOfBackups() = runTest {
        val real = AndroidPasskeys(context)
        assertNull(real.madeHere())
        real.rememberMadeHere("key_9")
        assertEquals("key_9", AndroidPasskeys(context).madeHere())
        assertTrue(context.noBackupFilesDir.list().orEmpty().isNotEmpty())
        real.rememberMadeHere(null)
        assertNull(real.madeHere())
    }

    // Devices

    @Test
    fun aDeviceIsLoggedOutOnlyAfterAYes() = runTest {
        val model = security()
        val tablet = family.devices.value.first { it.uid == "uid_tab" }
        model.ask(Question.LogOut(tablet))
        model.answerNo()
        advanceUntilIdle()
        assertFalse(calls.any { it.startsWith("signOutDevice") })
        model.ask(Question.LogOut(tablet))
        model.answerYes()
        advanceUntilIdle()
        assertTrue("signOutDevice uid_tab" in calls)
        assertEquals("Galaxy Tab S10", model.state.value.note?.name)
        assertTrue(model.state.value.leaving.isEmpty())
    }

    @Test
    fun aDeviceThatIsAlreadyGoneCountsAsLoggedOut() = runTest {
        val model = security()
        family.fake.failWith = Reason.NoLongerThere
        model.ask(Question.LogOut(family.devices.value.first()))
        model.answerYes()
        advanceUntilIdle()
        assertEquals(false, model.state.value.note?.isError)
    }

    @Test
    fun quietDevicesBecomeOfflineAndCanBeTriedAgain() = runTest {
        family.devicesFlow = MutableStateFlow(null).let { flow { it.collect { } } }
        val model = security()
        assertEquals(Load.Loading, model.state.value.devices)
        advanceTimeBy(10_001)
        assertEquals(Load.Offline, model.state.value.devices)
        family.devicesFlow = family.devices
        model.retryDevices()
        advanceUntilIdle()
        assertEquals(3, model.state.value.devices.value?.size)
    }

    // PIN

    @Test
    fun twoDifferentPinsAreNotSent() = runTest {
        val model = PinViewModel(family)
        model.first.setTextAndPlaceCursorAtEnd("7391")
        model.second.setTextAndPlaceCursorAtEnd("7392")
        model.save()
        advanceUntilIdle()
        assertEquals(R.string.security_pin_mismatch, model.state.value.secondProblem)
        assertEquals("", model.second.text.toString())
        assertTrue(calls.isEmpty())
    }

    @Test
    fun aSavedPinIsForgottenAndNeverInTheState() = runTest {
        val model = PinViewModel(family)
        model.first.setTextAndPlaceCursorAtEnd("7391")
        model.second.setTextAndPlaceCursorAtEnd("7391")
        model.save()
        assertTrue(model.state.value.saving)
        assertFalse("7391" in model.state.value.toString())
        advanceUntilIdle()
        assertTrue(model.state.value.saved)
        assertEquals("", model.first.text.toString() + model.second.text)
    }

    @Test
    fun aFailedPinCanBeSentAgain() = runTest {
        val model = PinViewModel(family)
        model.first.setTextAndPlaceCursorAtEnd("7391")
        model.second.setTextAndPlaceCursorAtEnd("7391")
        family.fake.failWith = Reason.Offline
        model.save()
        advanceUntilIdle()
        assertEquals(R.string.security_problem_offline, model.state.value.note?.text)
        family.fake.failWith = null
        model.save()
        advanceUntilIdle()
        assertTrue(model.state.value.saved)
    }

    // Pairing

    @Test
    fun aCodeCountsDownAndIsReplacedWhileUnlocked() = runTest {
        family.unlock.unlockWithPin("1234")
        val model = pair()
        val first = model.state.value as PairState.Code
        assertEquals(900L, first.secondsLeft)
        family.time = family.time.plusSeconds(61)
        model.tick()
        assertEquals(839L, (model.state.value as PairState.Code).secondsLeft)
        family.time = family.time.plusSeconds(839)
        model.tick()
        advanceUntilIdle()
        val second = model.state.value as PairState.Code
        assertTrue(second.replacesOld)
        assertFalse(first.token == second.token)
    }

    @Test
    fun aCodeThatRunsOutWhileLockedWaitsForTheParent() = runTest {
        val model = pair()
        family.time = family.time.plusSeconds(900)
        model.tick()
        advanceUntilIdle()
        assertEquals(PairState.RanOut, model.state.value)
        assertEquals(1, family.codes)
        model.newCode()
        advanceUntilIdle()
        assertEquals(900L, (model.state.value as PairState.Code).secondsLeft)
    }

    @Test
    fun aWrongPhoneClockStillGivesFifteenMinutes() = runTest {
        for (offset in listOf(-7200L, 7200L)) {
            val model = PairViewModel(family) { family.time.plusSeconds(offset) }
            runCurrent()
            assertEquals(900L, (model.state.value as PairState.Code).secondsLeft)
        }
    }

    @Test
    fun aRefusedCodeCanBeTriedAgain() = runTest {
        family.fake.failWith = Reason.Offline
        val model = pair()
        assertEquals(R.string.security_problem_offline, (model.state.value as PairState.Failed).note.text)
        family.fake.failWith = null
        model.newCode()
        advanceUntilIdle()
        assertTrue(model.state.value is PairState.Code)
    }

    // Bedtime

    @Test
    fun bothTimesAndTheSwitchAreSavedTogether() = runTest {
        val model = bedtime()
        model.setStart(LocalTime.of(20, 30))
        assertEquals(LocalTime.of(20, 30), model.state.value.shown?.start)
        advanceUntilIdle()
        model.setEnabled(false)
        advanceUntilIdle()
        assertEquals(listOf("setBedtime true 20:30 07:00", "setBedtime false 20:30 07:00"), calls)
    }

    @Test
    fun equalTimesAreNotSent() = runTest {
        val model = bedtime()
        model.setEnd(LocalTime.of(21, 0))
        advanceUntilIdle()
        assertEquals(R.string.security_bedtime_same, model.state.value.note?.text)
        assertEquals(LocalTime.of(7, 0), model.state.value.shown?.end)
        assertTrue(calls.isEmpty())
    }

    @Test
    fun aFailedSaveGoesBackAndSaysWhy() = runTest {
        val model = bedtime()
        for (reason in Reason.entries) {
            family.fake.failWith = reason
            model.setEnd(LocalTime.of(6, 15))
            advanceUntilIdle()
            assertEquals(LocalTime.of(7, 0), model.state.value.shown?.end)
            assertNull(model.state.value.saving)
            assertTrue(model.state.value.note?.because != null)
        }
    }

    @Test
    fun aChangeFromAnotherPhoneShows() = runTest {
        val model = bedtime()
        family.fake.security.setBedtime(Bedtime(true, LocalTime.of(19, 0), LocalTime.of(6, 0)))
        advanceUntilIdle()
        assertEquals(LocalTime.of(19, 0), model.state.value.shown?.start)
    }

    @Test
    fun bedtimeWithNothingToShowIsOffline() = runTest {
        family.bedtimeFlow = emptyFlow()
        val model = bedtime()
        advanceTimeBy(10_001)
        assertEquals(Load.Offline, model.state.value.saved)
        model.setEnabled(false)
        advanceUntilIdle()
        assertTrue(calls.isEmpty())
        family.bedtimeFlow = flowOf(Bedtime(false, LocalTime.of(21, 0), LocalTime.of(7, 0)))
        model.retry()
        advanceUntilIdle()
        assertEquals(false, model.state.value.shown?.enabled)
    }

    @Test
    fun nightsAreOnePieceAndDaysOverNoonAreTwo() {
        assertEquals(listOf(0.375f..0.7916667f), bedtimeParts(LocalTime.of(21, 0), LocalTime.of(7, 0)))
        assertEquals(1, bedtimeParts(LocalTime.of(1, 0), LocalTime.of(7, 0)).size)
        assertEquals(2, bedtimeParts(LocalTime.of(10, 0), LocalTime.of(14, 0)).size)
        assertEquals(1, bedtimeParts(LocalTime.of(21, 0), LocalTime.NOON).size)
        assertEquals(1, bedtimeParts(LocalTime.NOON, LocalTime.of(13, 0)).size)
    }

    @Test
    fun timesFollowThePhonesFormat() {
        val twelve = Clock(false, java.util.Locale.US)
        assertEquals("9\u00A0PM", twelve.short(LocalTime.of(21, 0)))
        assertEquals("9:05\u00A0PM", twelve.short(LocalTime.of(21, 5)))
        assertEquals("12:00\u00A0AM", twelve.full(LocalTime.MIDNIGHT))
        assertEquals("21:00", Clock(true, java.util.Locale.US).short(LocalTime.of(21, 0)))
        assertNull(timeAgo(Instant.EPOCH, Instant.EPOCH.plusSeconds(59)))
        assertEquals("5 minutes ago", timeAgo(Instant.EPOCH, Instant.EPOCH.plusSeconds(300)))
    }
}
