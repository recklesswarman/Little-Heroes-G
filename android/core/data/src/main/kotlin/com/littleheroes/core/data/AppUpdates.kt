package com.littleheroes.core.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.URI
import java.security.MessageDigest
import java.time.Instant
import kotlin.coroutines.CoroutineContext

/** New versions of this app, from the family's own private download. Only for parents: the server asks for an open parent session. */
interface UpdatesRepository {
    val update: StateFlow<AppUpdate>

    /** Asks for the newest version, and for the PIN when that is needed. Leaves a running download alone. */
    suspend fun look()

    /** The same without ever asking for the PIN, and at most once an hour. Does nothing while locked or offline. */
    suspend fun lookIfUnlocked()

    /** Goes on when the page is left. [AppUpdate.step] says how it goes. */
    fun download()

    /** Stops the download and deletes what is there. */
    fun cancel()

    /** Whether Android lets this app install its own new versions. Can change whenever the parent was in Android's settings. */
    fun permission(): InstallPermission

    /** Hands the checked file to Android, which may ask the parent first and closes the app while it updates. */
    fun install()
}

enum class InstallPermission {
    Given,

    /** The parent can turn it on in Android's settings. */
    NotYet,

    /** Family Link or another rule on this device keeps it off. */
    Blocked,
}

data class AppRelease(
    val version: Long,
    val sizeBytes: Long,
    val sha256: String,
    val builtAt: Instant,
    val whatsNew: List<String> = emptyList(),
)

data class AppUpdate(
    val installed: Long,
    /** The newest version that the server offers, also when it is the one installed. Null until asked, and when there is none. */
    val newest: AppRelease? = null,
    val checkedAt: Instant? = null,
    val step: UpdateStep = UpdateStep.None,
) {
    val isNewer: Boolean get() = newest != null && newest.version > installed
}

sealed interface UpdateStep {
    data object None : UpdateStep
    data class Downloading(val bytes: Long) : UpdateStep

    /** Here, complete and checked. */
    data object Ready : UpdateStep
    data object Installing : UpdateStep
    data class Stopped(val why: UpdateProblem) : UpdateStep
}

enum class UpdateProblem { ConnectionLost, NoAnswer, NoRoom, CheckFailed, NotInstalled }

internal const val RELEASE_PATH = "/api/android/release"
internal const val RELEASE_FILE_PATH = "/api/android/release/file"

/** Where the new version comes from. Throws [IOException] when the connection is lost. */
internal fun interface FileServer {
    /** Writes the file to [to] while it arrives. A refusal says why in [ServerAnswer.body], and writes nothing. */
    suspend fun load(path: String, headers: Map<String, String>, to: OutputStream, onBytes: (Long) -> Unit): ServerAnswer
}

internal class HostedFiles(
    private val origin: String = WEB_ORIGIN,
    private val patienceMs: Int = 30_000,
    private val io: CoroutineDispatcher = Dispatchers.IO,
) : FileServer {
    override suspend fun load(path: String, headers: Map<String, String>, to: OutputStream, onBytes: (Long) -> Unit): ServerAnswer = coroutineScope {
        val connection = URI(origin + path).toURL().openConnection() as HttpURLConnection
        // A read can wait a long time for the next bytes. Closing the connection ends it at once.
        val closer = launch(io, CoroutineStart.UNDISPATCHED) {
            try {
                awaitCancellation()
            } finally {
                connection.disconnect()
            }
        }
        try {
            withContext(io) {
                connection.connectTimeout = patienceMs
                connection.readTimeout = patienceMs
                // The sign-in token must not follow a redirect to another address.
                connection.instanceFollowRedirects = false
                headers.forEach(connection::setRequestProperty)
                connection.doOutput = true
                connection.outputStream.close()
                val status = connection.responseCode
                if (status != HttpURLConnection.HTTP_OK) {
                    val why = if (status in 200..299) connection.inputStream else connection.errorStream
                    return@withContext ServerAnswer(status, why?.use { it.readBytes() } ?: ByteArray(0))
                }
                connection.inputStream.use { from ->
                    val buffer = ByteArray(BUFFER)
                    var bytes = 0L
                    while (true) {
                        val count = from.read(buffer)
                        if (count < 0) break
                        ensureActive()
                        to.write(buffer, 0, count)
                        bytes += count
                        onBytes(bytes)
                    }
                }
                ServerAnswer(status, ByteArray(0))
            }
        } finally {
            closer.cancel()
        }
    }

    private companion object {
        const val BUFFER = 64 * 1024
    }
}

/** What an app file says about itself. */
internal data class AppFile(val name: String, val version: Long, val signers: Set<String>)

/** This app as Android knows it. */
internal interface AppInstaller {
    val installed: AppFile

    /** Null when Android can't read [file] as an app. */
    fun read(file: File): AppFile?
    fun permission(): InstallPermission

    /** Whether [bytes] fit where [folder] is. Android may empty other apps' caches for them. */
    fun makeRoom(folder: File, bytes: Long): Boolean

    /** Calls [onAsking] when Android asks the parent in a window of its own. A real update ends this app before it returns. */
    suspend fun install(file: File, onAsking: () -> Unit): InstallAnswer
}

internal enum class InstallAnswer { Done, ParentSaidNo, Failed }

/** What [HouseholdUpdates] needs from the device. Without it there is nothing to install, as in most tests. */
internal class UpdateParts(
    val folder: File = File(System.getProperty("java.io.tmpdir"), "no-app-updates"),
    val installer: AppInstaller = NoInstaller,
    val files: FileServer = HostedFiles(),
)

private object NoInstaller : AppInstaller {
    override val installed = AppFile("", 0, emptySet())
    override fun read(file: File): AppFile? = null
    override fun permission() = InstallPermission.Blocked
    override fun makeRoom(folder: File, bytes: Long) = false
    override suspend fun install(file: File, onAsking: () -> Unit) = InstallAnswer.Failed
}

internal class HouseholdUpdates(
    private val server: HomeServer,
    parts: UpdateParts,
    private val account: StateFlow<Account>,
    private val idToken: suspend () -> String?,
    private val session: ParentSession,
    private val disk: CoroutineContext,
    private val now: () -> Instant,
    private val scope: CoroutineScope,
) : UpdatesRepository {
    private val files = parts.files
    private val installer = parts.installer
    private val folder = parts.folder
    private val installed = installer.installed.version
    override val update = MutableStateFlow(AppUpdate(installed))
    private val guard = Any()
    private var work: Job? = null

    init {
        // What is left of a download that was cut short, and of the version that is installed by now.
        scope.launch(disk) {
            folder.listFiles()?.forEach { if (it.version()?.let { version -> version > installed } != true) it.delete() }
        }
        scope.launch {
            var last: Pair<String, String>? = null
            account.map { (it as? Account.Ready)?.let { home -> home.uid to home.householdCode } }.distinctUntilChanged().collect { home ->
                val isSomebodyElse = last != null
                last = home
                // The app starts without a family too, and then keeps what it has.
                if (!isSomebodyElse) return@collect
                synchronized(guard) { work }?.apply {
                    cancel()
                    join()
                }
                update.value = AppUpdate(installed)
                withContext(disk) { folder.deleteRecursively() }
            }
        }
    }

    override suspend fun look() {
        if (isBusy()) return
        found(session.withParent(WaitingTask(ParentTask.UpdateApp)) { ask() })
    }

    override suspend fun lookIfUnlocked() {
        val last = update.value.checkedAt
        if (isBusy() || session.unlockedUntil.value == null || last != null && now() < last.plusSeconds(QUIET_SECONDS)) return
        try {
            found(ask())
        } catch (_: HeroException) {
            // Nobody asked for this look. The App updates page says what is wrong when it is opened.
        }
    }

    override fun download() = start {
        step(UpdateStep.Downloading(0))
        try {
            session.withParent(WaitingTask(ParentTask.UpdateApp)) {
                // Asked again, because an even newer version may be there since the page was opened.
                val release = ask()
                found(release)
                when {
                    release == null || !update.value.isNewer -> step(UpdateStep.None)
                    update.value.step != UpdateStep.Ready -> load(release)
                }
            }
        } catch (e: HeroException) {
            val why = when (e.reason) {
                // The parent closed the PIN screen.
                Reason.Cancelled -> null
                Reason.Offline -> UpdateProblem.ConnectionLost
                else -> UpdateProblem.NoAnswer
            }
            step(if (why == null) UpdateStep.None else UpdateStep.Stopped(why))
        }
    }

    override fun cancel() {
        synchronized(guard) { work?.takeIf { update.value.step is UpdateStep.Downloading } }?.cancel()
    }

    override fun permission() = installer.permission()

    override fun install() = start {
        val file = update.value.newest?.let(::fileOf) ?: return@start
        step(UpdateStep.Installing)
        val answer = installer.install(file) { step(UpdateStep.Ready) }
        if (answer == InstallAnswer.Failed) withContext(disk) { file.delete() }
        step(if (answer == InstallAnswer.Failed) UpdateStep.Stopped(UpdateProblem.NotInstalled) else UpdateStep.Ready)
    }

    private fun isBusy() = update.value.step.let { it is UpdateStep.Downloading || it == UpdateStep.Installing }

    /** One at a time. Android doesn't say when its own question is simply left open, so Install can be tapped again then. */
    private fun start(action: suspend () -> Unit) {
        synchronized(guard) {
            val before = work
            if (before?.isActive == true && isBusy()) return
            work = scope.launch {
                before?.cancelAndJoin()
                try {
                    action()
                } catch (e: CancellationException) {
                    step(UpdateStep.None)
                    throw e
                }
            }
        }
    }

    private fun step(step: UpdateStep) = update.update { it.copy(step = step) }

    private suspend fun found(newest: AppRelease?) {
        val isHere = newest != null && newest.version > installed && withContext(disk) { problemWith(fileOf(newest), newest) == null }
        update.update {
            val step = when {
                isHere -> UpdateStep.Ready
                it.step is UpdateStep.Downloading -> it.step
                else -> UpdateStep.None
            }
            it.copy(newest = newest, checkedAt = now(), step = step)
        }
    }

    private suspend fun headers(): Map<String, String> {
        val home = account.ready()
        val token = heroErrors { idToken() } ?: throw HeroException(Reason.NotAllowed)
        return mapOf("Authorization" to "Bearer $token", "X-Household-Code" to home.householdCode)
    }

    private suspend fun ask(): AppRelease? {
        val answer = online { server.send(RELEASE_PATH, headers(), "{}") }
        val data = answer.orRefusal()
        if (data?.get("ok") != true) throw HeroException(Reason.Unknown)
        val release = data["release"] ?: return null
        return release.asFields()?.toRelease() ?: throw HeroException(Reason.Unknown)
    }

    private suspend fun load(release: AppRelease) {
        val part = withContext(disk) {
            folder.mkdirs()
            // An older one that was never installed.
            folder.listFiles()?.forEach(File::delete)
            File(folder, "${release.version}.part")
        }
        try {
            if (!withContext(disk) { installer.makeRoom(folder, release.sizeBytes * ROOM) }) return step(UpdateStep.Stopped(UpdateProblem.NoRoom))
            val answer = online {
                withContext(disk) {
                    part.outputStream().use { to ->
                        var shown = 0L
                        files.load(RELEASE_FILE_PATH, headers(), to) { bytes ->
                            if (bytes > release.sizeBytes) throw TooLong()
                            // Often enough for the bar, without drawing the page for every packet.
                            if (bytes - shown >= release.sizeBytes / STEPS || bytes == release.sizeBytes) {
                                shown = bytes
                                step(UpdateStep.Downloading(bytes))
                            }
                        }
                    }
                }
            }
            answer.orRefusal()
            if (answer.status != HttpURLConnection.HTTP_OK) return step(UpdateStep.Stopped(UpdateProblem.NoAnswer))
            val problem = withContext(disk) { problemWith(part, release) ?: if (part.renameTo(fileOf(release))) null else UpdateProblem.NoRoom }
            step(if (problem == null) UpdateStep.Ready else UpdateStep.Stopped(problem))
        } catch (_: TooLong) {
            step(UpdateStep.Stopped(UpdateProblem.CheckFailed))
        } finally {
            part.delete()
        }
    }

    /** Only the file that the server described, and only this app, newer than here and signed with the same key. */
    private fun problemWith(file: File, release: AppRelease): UpdateProblem? {
        val own = installer.installed
        val isRight = file.length() == release.sizeBytes && file.sha256() == release.sha256 &&
            installer.read(file) == own.copy(version = release.version) && own.signers.isNotEmpty()
        return when {
            isRight -> null
            // The answer has no length, so a connection that closes early looks like the end.
            file.length() < release.sizeBytes -> UpdateProblem.ConnectionLost
            else -> UpdateProblem.CheckFailed
        }
    }

    private fun fileOf(release: AppRelease) = File(folder, "${release.version}.apk")

    private class TooLong : RuntimeException()

    private companion object {
        /** The download, and Android's own copy while it installs. */
        const val ROOM = 2
        const val STEPS = 200
        const val QUIET_SECONDS = 60 * 60L
    }
}

private fun File.version(): Long? = name.takeIf { it.endsWith(".apk") }?.removeSuffix(".apk")?.toLongOrNull()

private fun File.sha256(): String {
    val digest = MessageDigest.getInstance("SHA-256")
    inputStream().use { from ->
        val buffer = ByteArray(64 * 1024)
        while (true) {
            val count = from.read(buffer)
            if (count < 0) break
            digest.update(buffer, 0, count)
        }
    }
    return digest.digest().toHex()
}

internal fun ByteArray.toHex() = joinToString("") { "%02x".format(it) }

private suspend fun <T> online(action: suspend () -> T): T = try {
    action()
} catch (e: IOException) {
    // Closing the connection for Cancel also ends in an IOException.
    currentCoroutineContext().ensureActive()
    throw HeroException(Reason.Offline, cause = e)
}

/** "Parent session ..." makes the session ask for the PIN again. */
private fun ServerAnswer.orRefusal(): Fields? {
    val data = parseJsonObject(body.decodeToString())
    if (status == HttpURLConnection.HTTP_UNAUTHORIZED || status == HttpURLConnection.HTTP_FORBIDDEN) {
        throw HeroException(Reason.NotAllowed, data?.text("error"))
    }
    return data
}

private fun Fields.toRelease(): AppRelease? {
    return AppRelease(
        version = number("versionCode")?.takeIf { it > 0 } ?: return null,
        sizeBytes = number("sizeBytes")?.takeIf { it > 0 } ?: return null,
        sha256 = text("sha256") ?: return null,
        builtAt = time("builtAt") ?: return null,
        whatsNew = (this["whatsNew"] as? List<*>).orEmpty().filterIsInstance<String>().filter(String::isNotBlank),
    )
}
