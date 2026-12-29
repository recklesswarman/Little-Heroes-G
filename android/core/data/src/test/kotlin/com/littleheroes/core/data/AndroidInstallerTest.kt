package com.littleheroes.core.data

import android.content.Context
import android.os.Looper
import android.os.UserManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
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
        for ((works, answer) in listOf(true to InstallAnswer.Done, false to InstallAnswer.Failed)) {
            val result = CoroutineScope(Dispatchers.Unconfined).async { installer.install(file) {} }
            val session = packages.mySessions.last()
            assertEquals(context.packageName, session.appPackageName)
            shadowOf(packages).run { if (works) setSessionSucceeds(session.sessionId) else setSessionFails(session.sessionId) }
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals(answer, runBlocking { result.await() })
        }
    }
}
