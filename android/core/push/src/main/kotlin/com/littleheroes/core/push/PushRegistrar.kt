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
    suspend fun register(code: String, role: String, heroId: String?, installationId: String)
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

    override suspend fun register(code: String, role: String, heroId: String?, installationId: String) {
        app() ?: return
        FirebaseMessaging.getInstance().register().await()
        push.registerPush(code, role, heroId, installationId)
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

class PushRegistrar(private val transport: PushTransport) {
    private var lastKey: RegistrationKey? = null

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
            transport.register(desired.code, desired.role, desired.heroId, fid)
            lastKey = desired
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Will retry on the next session or player change when online.
        }
    }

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
