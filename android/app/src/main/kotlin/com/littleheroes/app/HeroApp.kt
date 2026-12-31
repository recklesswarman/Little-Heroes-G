package com.littleheroes.app

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.littleheroes.core.data.Account
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.push.PushDestination
import com.littleheroes.core.push.PushEffect
import com.littleheroes.feature.signin.SignInFlow
import com.littleheroes.feature.signin.UnlockScreen
import com.littleheroes.widget.WidgetsEffect

/** Picks what to show: who uses the device, then joining or signing in, then that side of the app. */
@Composable
fun HeroApp(
    services: HeroServices,
    device: DeviceRoleStore,
    idleLock: IdleLock,
    pushDestination: PushDestination? = null,
    onConsumePush: () -> Unit = {},
) {
    val askAgain = { device.role = null }
    val switches by services.switches.switches.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val version = remember(context) { context.packageManager.getPackageInfo(context.packageName, 0).longVersionCode }
    if (version < switches.oldestVersion) {
        Surface(Modifier.fillMaxSize()) { TooOldScreen(services) }
        UnlockScreen(services)
        return
    }
    LaunchedEffect(pushDestination) {
        when (pushDestination) {
            null -> Unit
            // Never change device.role from an incoming Intent (other apps can start MainActivity).
            is PushDestination.ParentInbox, is PushDestination.ParentMessages, is PushDestination.ParentSpelling, is PushDestination.ParentUpdates ->
                if (device.role != DeviceRole.Parent) onConsumePush()
            is PushDestination.KidQuests -> {
                if (device.role == DeviceRole.Kid) {
                    pushDestination.heroId?.let(services.kid.players::choose)
                } else {
                    onConsumePush()
                }
            }
            is PushDestination.KidBrushing -> {
                if (device.role == DeviceRole.Kid) {
                    pushDestination.heroId?.let(services.kid.players::choose)
                } else {
                    onConsumePush()
                }
            }
            is PushDestination.KidShop -> {
                if (device.role == DeviceRole.Kid) {
                    pushDestination.heroId?.let(services.kid.players::choose)
                } else {
                    onConsumePush()
                }
            }
        }
    }
    WidgetsEffect(services, isParentDevice = device.role == DeviceRole.Parent)
    Surface(Modifier.fillMaxSize()) {
        when (device.role) {
            null -> WelcomeScreen(onPick = { device.role = it })
            DeviceRole.Kid -> KidApp(
                services,
                idleLock,
                onParentIsHere = { device.role = DeviceRole.Parent },
                onChangeRole = askAgain,
                pushDestination = pushDestination,
                onConsumePush = onConsumePush,
            )
            DeviceRole.Parent -> ParentApp(
                services,
                idleLock,
                onOpenKids = { device.role = DeviceRole.Kid },
                onChangeRole = askAgain,
                pushDestination = pushDestination,
                onConsumePush = onConsumePush,
            )
        }
    }
    // One for both sides, so it also covers the way from one to the other.
    if (device.role != null) {
        UnlockScreen(services)
        PushEffect(services, isParentDevice = device.role == DeviceRole.Parent)
    }
}

@Composable
private fun ParentApp(
    services: HeroServices,
    idleLock: IdleLock,
    onOpenKids: () -> Unit,
    onChangeRole: () -> Unit,
    pushDestination: PushDestination?,
    onConsumePush: () -> Unit,
) {
    val account by services.account.account.collectAsStateWithLifecycle()
    when (val current = account) {
        Account.Loading -> Loading()
        is Account.CantLoad -> CantLoadScreen(services, current.reason)
        Account.SignedOut, is Account.NoHousehold -> SignInFlow(services, onBack = onChangeRole)
        is Account.Ready -> key(current.uid, current.householdCode) {
            if (current.isParent) {
                ParentTabs(services, current, idleLock, onOpenKids = {
                    idleLock.endVisit()
                    onOpenKids()
                }, pushDestination = pushDestination, onConsumePush = onConsumePush)
            } else {
                NotParentScreen(services, current.email)
            }
        }
    }
}

@Composable
internal fun Loading() {
    val words = stringResource(R.string.loading)
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(Modifier.semantics { contentDescription = words })
    }
}
