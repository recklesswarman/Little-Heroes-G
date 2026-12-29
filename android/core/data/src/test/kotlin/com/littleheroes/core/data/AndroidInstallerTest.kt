package com.littleheroes.core.data

import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Looper
import android.os.UserManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import java.io.File

@RunWith(RobolectricTestRunner::class)
class AndroidInstallerTest {
    private val context: Context = RuntimeEnvironment.getApplication()
    private val installer = AndroidInstaller(context, Dispatchers.Unconfined)
    private val packages = context.packageManager.packageInstaller

    @Test
    fun `Android's switch and a rule on the device are told apart`() {
        shadowOf(context.packageManager).setCanRequestPackageInstalls(false)
        assertEquals(InstallPermission.NotYet, installer.permission())
        shadowOf(context.packageManager).setCanRequestPackageInstalls(true)
        assertEquals(InstallPermission.Given, installer.permission())
        val users = shadowOf(context.getSystemService(UserManager::class.java))
        users.setUserRestriction(android.os.Process.myUserHandle(), UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES, true)
        assertEquals(InstallPermission.Blocked, installer.permission())
    }

    @Test
    fun `a file that is no app has nothing to say`() {
        val file = File(context.cacheDir, "3.apk").apply { writeText("not an app") }
        assertNull(installer.read(file))
        assertEquals(context.packageName, installer.installed.name)
    }

    @Test
    fun `Android's answer comes back`() {
        val file = File(context.cacheDir, "3.apk").apply { writeText("an app") }
        val answers = mapOf(
            PackageInstaller.STATUS_SUCCESS to InstallAnswer.Done,
            PackageInstaller.STATUS_FAILURE_ABORTED to InstallAnswer.ParentSaidNo,
            PackageInstaller.STATUS_FAILURE_STORAGE to InstallAnswer.Failed,
        )
        for ((status, answer) in answers) {
            val result = CoroutineScope(Dispatchers.Unconfined).async { installer.install(file) {} }
            val session = packages.mySessions.single()
            assertEquals(context.packageName, session.appPackageName)
            // Robolectric's own answers don't say which session they are for, and a failure sends none.
            say(session.sessionId + 1, PackageInstaller.STATUS_FAILURE)
            assertFalse("the answer to another one", result.isCompleted)
            say(session.sessionId, status)
            assertEquals(answer, runBlocking { withTimeout(5_000) { result.await() } })
        }
    }

    private fun say(session: Int, status: Int) {
        val answer = Intent("com.littleheroes.UPDATE_ANSWER").setPackage(context.packageName)
        context.sendBroadcast(answer.putExtra(PackageInstaller.EXTRA_SESSION_ID, session).putExtra(PackageInstaller.EXTRA_STATUS, status))
        shadowOf(Looper.getMainLooper()).idle()
    }
}
