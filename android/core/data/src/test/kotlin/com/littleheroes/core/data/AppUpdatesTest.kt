package com.littleheroes.core.data

import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.net.InetSocketAddress
import java.net.SocketTimeoutException
import java.security.MessageDigest

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class AppUpdatesTest {
    @get:Rule
    val disk = TemporaryFolder()

    private val apk = ByteArray(1000) { it.toByte() }
    private val own = AppFile("com.littleheroes.app", 2, setOf("our key"))

    private var offered = 3L
    private var fingerprint = MessageDigest.getInstance("SHA-256").digest(apk).toHex()
    private var news = """["Widgets"]"""
    private var infoRefusal: String? = null
    private var isOffline = false
    private var asked = 0

    /** What Android reads in the file. */
    private var inFile: AppFile? = own.copy(version = 3)
    private var room = 2000L
    private var installAnswer = InstallAnswer.Done
    private val installs = mutableListOf<String>()

    /** What the download does. */
    private var send: suspend (java.io.OutputStream, (Long) -> Unit) -> ServerAnswer = { to, onBytes ->
        to.write(apk)
        onBytes(apk.size.toLong())
        ServerAnswer(200, ByteArray(0))
    }
    private var sentHeaders = emptyMap<String, String>()

    private val server = HomeServer { path, headers, _ ->
        assertEquals("/api/android/release", path)
        asked++
        sentHeaders = headers
        if (isOffline) throw IOException("gone")
        val refusal = infoRefusal?.also { infoRefusal = null }
        if (refusal != null) {
            ServerAnswer(403, """{"ok":false,"error":"$refusal"}""".encodeToByteArray())
        } else {
            val release = """{"versionCode":$offered,"versionName":"0.1.0","sizeBytes":${apk.size},"sha256":"$fingerprint","builtAt":"2026-12-30T10:00:00Z","whatsNew":$news}"""
            ServerAnswer(200, """{"ok":true,"release":${if (offered == 0L) "null" else release}}""".encodeToByteArray())
        }
    }

    private val installer = object : AppInstaller {
        override val installed = own
        override fun read(file: File) = inFile
        override fun permission() = InstallPermission.Given
        override fun makeRoom(folder: File, bytes: Long) = bytes <= room
        override suspend fun install(file: File, onAsking: () -> Unit): InstallAnswer {
            installs += file.name
            return installAnswer
        }
    }

    private val folder get() = File(disk.root, "updates")
    private fun left() = folder.list().orEmpty().toList()

    private fun TestScope.setup() = Setup(
        this, homeServer = server,
        updates = UpdateParts(folder, installer, { path, _, to, onBytes ->
            assertEquals("/api/android/release/file", path)
            send(to, onBytes)
        }),
    )
    private suspend fun TestScope.ready() = setup().unlocked()
    private val Setup.updates get() = services.updates
    private val Setup.step get() = updates.update.value.step

    @Test
    fun `a newer version is found with what is new`() = runTest {
        val setup = ready()
        setup.updates.look()
        val update = setup.updates.update.value
        assertTrue(update.isNewer)
        assertEquals(listOf("Widgets"), update.newest!!.whatsNew)
        assertEquals("Bearer token of uid_parent", sentHeaders["Authorization"])
        assertEquals("TESTFAM", sentHeaders["X-Household-Code"])
    }

    @Test
    fun `without room for the file and for Android's own copy nothing is downloaded`() = runTest {
        val setup = ready()
        setup.updates.look()
        room = 1999
        setup.updates.download()
        runCurrent()
        assertEquals(UpdateStep.Stopped(UpdateProblem.NoRoom), setup.step)
        assertEquals(emptyList<String>(), left())
    }

    @Test
    fun `the same or an older version, or none, is not an update`() = runTest {
        val setup = ready()
        for (version in listOf(2L, 1L, 0L)) {
            offered = version
            setup.updates.look()
            assertFalse(setup.updates.update.value.isNewer)
            setup.updates.download()
            runCurrent()
            assertEquals(UpdateStep.None, setup.step)
        }
        assertEquals(emptyList<String>(), left())
    }

    @Test
    fun `a build without what is new still counts`() = runTest {
        news = "null"
        val setup = ready()
        setup.updates.look()
        assertTrue(setup.updates.update.value.isNewer)
        assertEquals(emptyList<String>(), setup.updates.update.value.newest!!.whatsNew)
    }

    @Test
    fun `the quiet look never asks for the PIN, and only once an hour`() = runTest {
        val locked = setup()
        locked.updates.lookIfUnlocked()
        assertEquals(0, asked)
        assertFalse(locked.services.unlock.unlockWanted.value)
        locked.unlocked()
        infoRefusal = "Parent session expired. Please re-enter your PIN."
        locked.updates.lookIfUnlocked()
        assertFalse(locked.services.unlock.unlockWanted.value)
        assertNull(locked.updates.update.value.checkedAt)
        repeat(2) { locked.updates.lookIfUnlocked() }
        assertEquals(2, asked)
    }

    @Test
    fun `a checked download is ready, and Android gets that file`() = runTest {
        val setup = ready()
        setup.updates.look()
        setup.updates.download()
        runCurrent()
        assertEquals(UpdateStep.Ready, setup.step)
        assertEquals(listOf("3.apk"), left())
        installAnswer = InstallAnswer.ParentSaidNo
        setup.updates.install()
        runCurrent()
        assertEquals("it can be tapped again", UpdateStep.Ready, setup.step)
        installAnswer = InstallAnswer.Failed
        setup.updates.install()
        runCurrent()
        assertEquals(listOf("3.apk", "3.apk"), installs)
        assertEquals(UpdateStep.Stopped(UpdateProblem.NotInstalled), setup.step)
        assertEquals(emptyList<String>(), left())
    }

    @Test
    fun `a file that isn't exactly right is deleted`() = runTest {
        val setup = ready()
        setup.updates.look()
        fun Setup.gets(problem: UpdateProblem) {
            updates.download()
            runCurrent()
            assertEquals(UpdateStep.Stopped(problem), step)
            assertEquals(emptyList<String>(), left())
        }
        val right = fingerprint
        fingerprint = "0".repeat(64)
        setup.gets(UpdateProblem.CheckFailed)
        fingerprint = right
        for (wrong in listOf(null, own.copy(version = 3, signers = setOf("another key")), own.copy(version = 3, name = "com.other"), own)) {
            inFile = wrong
            setup.gets(UpdateProblem.CheckFailed)
        }
        inFile = own.copy(version = 3)
        val whole = send
        send = { to, onBytes ->
            whole(to, onBytes)
            to.write(1)
            onBytes(apk.size + 1L)
            ServerAnswer(200, ByteArray(0))
        }
        setup.gets(UpdateProblem.CheckFailed)
        send = { to, _ ->
            to.write(apk, 0, 500)
            ServerAnswer(200, ByteArray(0))
        }
        setup.gets(UpdateProblem.ConnectionLost)
        send = { _, _ -> throw IOException("gone") }
        setup.gets(UpdateProblem.ConnectionLost)
        send = { _, _ -> ServerAnswer(503, ByteArray(0)) }
        setup.gets(UpdateProblem.NoAnswer)
        send = whole
        setup.updates.download()
        runCurrent()
        assertEquals("trying again works", UpdateStep.Ready, setup.step)
    }

    @Test
    fun `Cancel stops it and deletes what is there`() = runTest {
        val setup = ready()
        setup.updates.look()
        send = { to, onBytes ->
            to.write(apk, 0, 500)
            onBytes(500)
            awaitCancellation()
        }
        setup.updates.download()
        runCurrent()
        assertEquals(UpdateStep.Downloading(500), setup.step)
        assertEquals(listOf("3.part"), left())
        setup.updates.look()
        assertEquals("a look leaves it alone", UpdateStep.Downloading(500), setup.step)
        setup.updates.cancel()
        runCurrent()
        assertEquals(UpdateStep.None, setup.step)
        assertEquals(emptyList<String>(), left())
    }

    @Test
    fun `when the parent session has ended, the PIN is asked and the download goes on`() = runTest {
        val setup = ready()
        setup.updates.look()
        infoRefusal = "Parent session expired. Please re-enter your PIN."
        setup.updates.download()
        runCurrent()
        assertEquals(listOf(WaitingTask(ParentTask.UpdateApp)), setup.services.unlock.waitingTasks.value)
        setup.services.unlock.unlockWithPin("1234")
        runCurrent()
        assertEquals(UpdateStep.Ready, setup.step)
    }

    @Test
    fun `a session that ends during the download doesn't stop it, and closing the PIN does`() = runTest {
        val setup = ready()
        setup.updates.look()
        val rest = CompletableDeferred<Unit>()
        val whole = send
        send = { to, onBytes ->
            rest.await()
            whole(to, onBytes)
        }
        setup.updates.download()
        runCurrent()
        setup.services.unlock.lock()
        rest.complete(Unit)
        runCurrent()
        assertEquals(UpdateStep.Ready, setup.step)

        folder.deleteRecursively()
        offered = 4
        setup.updates.download()
        runCurrent()
        setup.services.unlock.cancelUnlock()
        runCurrent()
        assertEquals(UpdateStep.None, setup.step)
    }

    @Test
    fun `no connection is said, for a look and for a download`() = runTest {
        val setup = ready()
        isOffline = true
        assertEquals(Reason.Offline, reasonOf { setup.updates.look() })
        setup.updates.download()
        runCurrent()
        assertEquals(UpdateStep.Stopped(UpdateProblem.ConnectionLost), setup.step)
    }

    @Test
    fun `the app starts with the finished file, without old ones and unfinished ones`() = runTest {
        folder.mkdirs()
        File(folder, "3.apk").writeBytes(apk)
        File(folder, "2.apk").writeBytes(apk)
        File(folder, "3.part").writeBytes(apk)
        val setup = ready()
        assertEquals(listOf("3.apk"), left())
        setup.updates.look()
        assertEquals(UpdateStep.Ready, setup.step)
    }

    @Test
    fun `signing out stops the download and leaves nothing`() = runTest {
        val setup = ready()
        setup.updates.look()
        send = { _, _ -> awaitCancellation() }
        setup.updates.download()
        runCurrent()
        setup.services.account.signOut()
        runCurrent()
        assertEquals(AppUpdate(installed = 2), setup.updates.update.value)
        assertEquals(emptyList<String>(), left())
    }

    @Test
    fun `the file comes in pieces, a refusal comes with its reason, and silence ends`() = runBlocking<Unit> {
        val web = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        val quit = CompletableDeferred<Unit>()
        web.executor = java.util.concurrent.Executors.newCachedThreadPool()
        web.createContext("/file") { call ->
            assertEquals("POST", call.requestMethod)
            assertEquals("Bearer t", call.requestHeaders.getFirst("Authorization"))
            call.sendResponseHeaders(200, 0)
            call.responseBody.use { it.write(apk) }
        }
        web.createContext("/no") { call ->
            val why = """{"error":"Parent session required."}""".encodeToByteArray()
            call.sendResponseHeaders(403, why.size.toLong())
            call.responseBody.use { it.write(why) }
        }
        web.createContext("/silent") { call ->
            call.sendResponseHeaders(200, 0)
            call.responseBody.write(1)
            call.responseBody.flush()
            runBlocking { quit.await() }
            call.close()
        }
        web.start()
        try {
            val address = "http://127.0.0.1:${web.address.port}"
            val files = HostedFiles(address)
            val headers = mapOf("Authorization" to "Bearer t")
            val to = ByteArrayOutputStream()
            var seen = 0L
            assertEquals(200, files.load("/file", headers, to) { seen = it }.status)
            assertArrayEquals(apk, to.toByteArray())
            assertEquals(1000L, seen)
            val refused = files.load("/no", headers, to) {}
            assertEquals(403, refused.status)
            assertTrue("Parent session" in refused.body.decodeToString())
            assertThrows(SocketTimeoutException::class.java) {
                runBlocking { HostedFiles(address, patienceMs = 200).load("/silent", headers, ByteArrayOutputStream()) {} }
            }
        } finally {
            quit.complete(Unit)
            web.stop(0)
        }
    }
}
