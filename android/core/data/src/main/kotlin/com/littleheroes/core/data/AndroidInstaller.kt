package com.littleheroes.core.data

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.os.UserManager
import android.os.storage.StorageManager
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.security.MessageDigest

/** Installs a new version of this app over itself. */
internal class AndroidInstaller(private val context: Context, private val io: CoroutineDispatcher = Dispatchers.IO) : AppInstaller {
    private val packages = context.packageManager

    override val installed: AppFile by lazy { packages.getPackageInfo(context.packageName, PackageManager.GET_SIGNING_CERTIFICATES).facts() }

    override fun read(file: File): AppFile? = packages.getPackageArchiveInfo(file.path, PackageManager.GET_SIGNING_CERTIFICATES)?.facts()

    private fun PackageInfo.facts() = AppFile(
        packageName, longVersionCode,
        signingInfo?.apkContentsSigners.orEmpty().map { MessageDigest.getInstance("SHA-256").digest(it.toByteArray()).toHex() }.toSet(),
    )

    override fun permission(): InstallPermission {
        val rules = context.getSystemService(UserManager::class.java)
        return when {
            rules.hasUserRestriction(UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES) ||
                rules.hasUserRestriction(UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES_GLOBALLY) ||
                rules.hasUserRestriction(UserManager.DISALLOW_INSTALL_APPS) -> InstallPermission.Blocked
            packages.canRequestPackageInstalls() -> InstallPermission.Given
            else -> InstallPermission.NotYet
        }
    }

    override fun makeRoom(folder: File, bytes: Long): Boolean {
        val storage = context.getSystemService(StorageManager::class.java)
        return try {
            val place = storage.getUuidForPath(folder)
            (storage.getAllocatableBytes(place) >= bytes).also { fits -> if (fits) storage.allocateBytes(place, bytes) }
        } catch (_: IOException) {
            false
        }
    }

    override suspend fun install(file: File, onAsking: () -> Unit): InstallAnswer {
        val installer = packages.packageInstaller
        val answers = Channel<Intent>(Channel.UNLIMITED)
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                answers.trySend(intent)
            }
        }
        ContextCompat.registerReceiver(context, receiver, IntentFilter(ACTION), ContextCompat.RECEIVER_NOT_EXPORTED)
        var session = NONE
        try {
            session = withContext(io) { hand(installer, file) }
            // Android asks "Update this app?" in a window of its own, and then answers a second time.
            while (true) {
                val answer = answers.receive()
                if (answer.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, NONE) != session) continue
                when (answer.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
                    PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                        context.startActivity(answer.question() ?: return InstallAnswer.Failed)
                        onAsking()
                    }
                    PackageInstaller.STATUS_SUCCESS -> return InstallAnswer.Done
                    PackageInstaller.STATUS_FAILURE_ABORTED -> return InstallAnswer.ParentSaidNo
                    else -> return InstallAnswer.Failed
                }
            }
        } catch (_: IOException) {
            return InstallAnswer.Failed
        } catch (_: SecurityException) {
            // Turned off in Android's settings a moment ago.
            return InstallAnswer.Failed
        } finally {
            context.unregisterReceiver(receiver)
        }
    }

    private fun hand(installer: PackageInstaller, file: File): Int {
        // One that the parent left open before.
        installer.mySessions.forEach { installer.abandonSession(it.sessionId) }
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(context.packageName)
            setSize(file.length())
            setInstallReason(PackageManager.INSTALL_REASON_USER)
            setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        }
        val id = installer.createSession(params)
        installer.openSession(id).use { session ->
            session.openWrite("base.apk", 0, file.length()).use { to ->
                file.inputStream().use { it.copyTo(to) }
                session.fsync(to)
            }
            // Android fills in its answer, so the intent has to be mutable. It names this app, so no other one gets it.
            val answer = PendingIntent.getBroadcast(
                context, id, Intent(ACTION).setPackage(context.packageName), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
            )
            session.commit(answer.intentSender)
        }
        return id
    }

    private fun Intent.question(): Intent? =
        IntentCompat.getParcelableExtra(this, Intent.EXTRA_INTENT, Intent::class.java)?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    private companion object {
        const val ACTION = "com.littleheroes.UPDATE_ANSWER"
        const val NONE = -1
    }
}
