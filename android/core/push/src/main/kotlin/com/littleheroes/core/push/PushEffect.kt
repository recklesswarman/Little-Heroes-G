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

object PushRegistry {
    @Volatile
    private var registrar: PushRegistrar? = null

    fun registrar(context: Context): PushRegistrar =
        registrar ?: synchronized(this) {
            registrar ?: PushRegistrar(FirebasePushTransport(context.applicationContext)).also { registrar = it }
        }

    suspend fun unregisterBeforeSignOut(context: Context, services: HeroServices) {
        registrar(context).unregister(services.account.account.value)
    }
}

@Composable
fun PushEffect(services: HeroServices, isParentDevice: Boolean) {
    val context = LocalContext.current.applicationContext
    val account by services.account.account.collectAsStateWithLifecycle()
    val unlockedUntil by services.unlock.unlockedUntil.collectAsStateWithLifecycle()
    val kidId = if (!isParentDevice && account is Account.Ready) {
        val player by services.kid.players.player.collectAsStateWithLifecycle()
        (player as? Player.Playing)?.kid?.id
    } else {
        null
    }

    LaunchedEffect(account, isParentDevice, unlockedUntil != null, kidId) {
        PushRegistry.registrar(context).sync(
            account = account,
            isParentDevice = isParentDevice,
            unlocked = unlockedUntil != null,
            kidId = kidId,
        )
    }

    val askNow = account is Account.Ready && (isParentDevice || kidId != null)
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
