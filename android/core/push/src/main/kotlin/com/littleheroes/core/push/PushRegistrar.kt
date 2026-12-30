package com.littleheroes.core.push

import android.content.Context
import com.google.firebase.FirebaseApp
import com.google.firebase.installations.FirebaseInstallations
import com.google.firebase.messaging.FirebaseMessaging
import com.littleheroes.core.data.Account
import com.littleheroes.core.data.PushRepository
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withTimeoutOrNull

interface PushTransport {
    suspend fun installationId(): String?
    suspend fun register(code: String, role: String, heroId: String?, installationId: String, appVersion: Long?)
    suspend fun unregister(code: String, installationId: String)
}

internal class FirebasePushTransport(
    private val context: Context,
    private val push: PushRepository,
) : PushTransport {
    private fun app(): FirebaseApp? =
        FirebaseApp.getApps(context).find { it.name == FirebaseApp.DEFAULT_APP_NAME }
            ?: FirebaseApp.getApps(context).firstOrNull()

    override suspend fun installationId(): String? = try {
        val firebase = app() ?: return null
        FirebaseInstallations.getInstance(firebase).id.await()
            .trim()
            .takeIf { it.isNotEmpty() }
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }

    override suspend fun register(code: String, role: String, heroId: String?, installationId: String, appVersion: Long?) {
        app() ?: return
        FirebaseMessaging.getInstance().register().await()
        push.registerPush(code, role, heroId, installationId, appVersion)
    }

    override suspend fun unregister(code: String, installationId: String) {
        app() ?: return
        push.unregisterPush(code, installationId)
    }
}

data class RegistrationKey(
    val uid: String,
    val code: String,
    val role: String,
    val heroId: String?,
)

/** [appVersion] is the version of this app. After an update the app starts afresh, so it signs up again with the new one. */
class PushRegistrar(private val transport: PushTransport, private val appVersion: Long) {
    @Volatile
    private var lastKey: RegistrationKey? = null

    @Volatile
    private var lastId: String? = null

    suspend fun sync(
        account: Account,
        isParentDevice: Boolean,
        unlocked: Boolean,
        kidId: String?,
    ) {
        val desired = when (account) {
            is Account.Ready -> when {
                isParentDevice && account.isParent && unlocked ->
                    RegistrationKey(account.uid, account.householdCode, "parent", null)
                !account.isParent && !isParentDevice && !kidId.isNullOrBlank() ->
                    RegistrationKey(account.uid, account.householdCode, "kid", kidId)
                else -> null
            }
            Account.SignedOut, is Account.NoHousehold -> {
                lastKey = null
                null
            }
            Account.Loading, is Account.CantLoad -> null
        } ?: return

        if (desired == lastKey) return
        val fid = transport.installationId() ?: return
        try {
            signUp(desired, fid)
            lastId = fid
            lastKey = desired
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Will retry on the next session or player change when online.
        }
    }

    /** Firebase gave the device a new ID, so the family has to know it by that one. */
    suspend fun idChanged(installationId: String) {
        val key = lastKey ?: return // Not signed up yet, or not since the app started: the next [sync] does it.
        if (installationId == lastId) return
        try {
            signUp(key, installationId)
            lastId = installationId
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Offline, or a parent whose session has ended: sign up again at the next [sync].
            lastKey = null
        }
    }

    /** Only a parent's phone says its version, because only parents hear of a new one. */
    private suspend fun signUp(key: RegistrationKey, installationId: String) =
        transport.register(key.code, key.role, key.heroId, installationId, appVersion.takeIf { key.role == "parent" })

    suspend fun unregister(account: Account) {
        val ready = account as? Account.Ready
        lastKey = null
        if (ready == null) return
        withTimeoutOrNull(3_000) {
            try {
                val fid = transport.installationId() ?: return@withTimeoutOrNull
                transport.unregister(ready.householdCode, fid)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Sign-out proceeds even if offline; stale devices are pruned server-side.
            }
        }
    }
}
