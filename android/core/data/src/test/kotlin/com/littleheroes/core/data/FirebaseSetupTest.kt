package com.littleheroes.core.data

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
class FirebaseSetupTest {
    private val context: Context = RuntimeEnvironment.getApplication()

    @Test
    fun `firebase starts from code, once`() {
        val app = firebaseApp(context)
        assertEquals("little-heroes-quest-8842", app.options.projectId)
        assertSame(app, firebaseApp(context))
    }

    @Test
    fun `the app gets its services`() {
        assertEquals(Account.Loading::class, createHeroServices(context).account.account.value::class)
    }

    @Test
    fun `the device remembers its ID, household and wrong PINs`() {
        val first = SavedDevice(context)
        assertTrue(Regex("^dev_[0-9a-f]{32}_[0-9a-z]+$").matches(first.deviceId))
        assertNull(first.membership)
        first.membership = Membership("uid", "TESTFAM", true)
        first.wrongPins = WrongPins(6, START)

        val second = SavedDevice(context)
        assertEquals(first.deviceId, second.deviceId)
        assertEquals(Membership("uid", "TESTFAM", true), second.membership)
        assertEquals(WrongPins(6, START), second.wrongPins)
        // As after a reinstall.
        assertTrue(context.noBackupFilesDir.deleteRecursively())
        assertNotEquals(first.deviceId, SavedDevice(context).deviceId)
        second.membership = null
        assertNull(SavedDevice(context).membership)
    }
}
