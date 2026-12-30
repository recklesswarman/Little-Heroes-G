package com.littleheroes.core.push

import android.Manifest
import android.content.Context
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.edit
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.littleheroes.core.data.Account
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.Player
import com.littleheroes.core.data.PushRepository

object PushRegistry {
    @Volatile
    private var registrar: PushRegistrar? = null

    @Volatile
    private var lastPush: PushRepository? = null

    fun registrar(context: Context, push: PushRepository): PushRegistrar {
        val current = registrar
        if (current != null && lastPush === push) return current
        return synchronized(this) {
            val existing = registrar
            if (existing != null && lastPush === push) {
                existing
            } else {
                PushRegistrar(FirebasePushTransport(context.applicationContext, push), PushNotifier.installedVersion(context)).also {
                    registrar = it
                    lastPush = push
                }
            }
        }
    }

    /** Without a registrar the app isn't open, and it signs up with the new ID when it opens. */
    suspend fun idChanged(installationId: String) {
        registrar?.idChanged(installationId)
    }

    suspend fun unregisterBeforeSignOut(context: Context, services: HeroServices) {
        registrar(context, services.push).unregister(services.account.account.value)
    }
}

@Composable
fun PushEffect(services: HeroServices, isParentDevice: Boolean) {
    val context = LocalContext.current.applicationContext
    val account by services.account.account.collectAsStateWithLifecycle()
    val unlockedUntil by services.unlock.unlockedUntil.collectAsStateWithLifecycle()
    // Keep a parent's phone registered as a parent even while it is temporarily showing the kids' side.
    val effectiveParentDevice = isParentDevice || (account as? Account.Ready)?.isParent == true
    val kidId = if (!effectiveParentDevice && account is Account.Ready) {
        val player by services.kid.players.player.collectAsStateWithLifecycle()
        (player as? Player.Playing)?.kid?.id
    } else {
        null
    }

    LaunchedEffect(services.push, account, effectiveParentDevice, unlockedUntil != null, kidId) {
        PushRegistry.registrar(context, services.push).sync(
            account = account,
            isParentDevice = effectiveParentDevice,
            unlocked = unlockedUntil != null,
            kidId = kidId,
        )
    }

    val askNow = account is Account.Ready && (effectiveParentDevice || kidId != null)
    val askPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    LaunchedEffect(askNow) {
        if (!askNow || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return@LaunchedEffect
        if (PushNotifier.hasPermission(context)) return@LaunchedEffect
        val prefs = context.getSharedPreferences("push", Context.MODE_PRIVATE)
        if (prefs.getBoolean("asked_permission", false)) return@LaunchedEffect
        prefs.edit { putBoolean("asked_permission", true) }
        askPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
    }
}
