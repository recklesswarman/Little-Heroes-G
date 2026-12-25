package com.littleheroes.app

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.littleheroes.core.data.Account
import com.littleheroes.core.data.HeroServices
import com.littleheroes.feature.signin.SignInFlow
import com.littleheroes.feature.signin.UnlockScreen

/** Picks what to show: who uses the device, then sign-in, then the parent's tabs. */
@Composable
fun HeroApp(services: HeroServices?, device: DeviceRoleStore, idleLock: IdleLock?) {
    val askAgain = { device.role = null }
    Surface(Modifier.fillMaxSize()) {
        when (device.role) {
            null -> WelcomeScreen(onPick = { device.role = it })
            DeviceRole.Kid -> NotReadyScreen(R.string.kid_not_ready, R.string.kid_not_ready_detail, askAgain)
            DeviceRole.Parent -> if (services == null || idleLock == null) {
                NotReadyScreen(R.string.parent_not_ready, R.string.parent_not_ready_detail, askAgain)
            } else {
                ParentApp(services, idleLock, onChangeRole = askAgain)
            }
        }
    }
}

@Composable
private fun ParentApp(services: HeroServices, idleLock: IdleLock, onChangeRole: () -> Unit) {
    val account by services.account.account.collectAsStateWithLifecycle()
    when (val current = account) {
        Account.Loading -> Loading()
        Account.SignedOut, is Account.NoHousehold -> SignInFlow(services, onBack = onChangeRole)
        is Account.Ready -> key(current.uid, current.householdCode) {
            if (current.isParent) ParentTabs(services, current, idleLock) else NotParentScreen(services, current.email)
        }
    }
    UnlockScreen(services)
}

@Composable
private fun Loading() {
    val words = stringResource(R.string.loading)
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(Modifier.semantics { contentDescription = words })
    }
}
