package com.littleheroes.feature.security

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.rememberViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.HeroServices
import java.time.Instant

/** Security tab, with its PIN, pairing, passkey and bedtime pages. Handles its own Back. */
@Composable
fun SecurityTab(services: HeroServices, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val passkeys = remember { AndroidPasskeys(context.applicationContext) }
    SecurityPages(services, passkeys, Instant::now, { requestAlertsOn(context) }, modifier)
}

/** The bedtime hours and alerts by themselves, for other places that link to them. */
@Composable
fun BedtimePage(services: HeroServices, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    BedtimePage(viewModel { BedtimeViewModel(services) }, { requestAlertsOn(context) }, onBack, modifier)
}

private enum class Page { Security, Pin, Pair, Bedtime }

@Composable
internal fun SecurityPages(
    services: HeroServices,
    passkeys: PhonePasskeys,
    now: () -> Instant,
    alertsOn: () -> Boolean?,
    modifier: Modifier = Modifier,
) {
    var page by rememberSaveable { mutableStateOf(Page.Security) }
    val home = { page = Page.Security }
    BackHandler(enabled = page != Page.Security, onBack = home)

    val security = viewModel { SecurityViewModel(services, passkeys) }
    when (page) {
        Page.Security -> SecurityPage(
            model = security,
            now = now,
            onPin = { page = Page.Pin },
            onPair = { page = Page.Pair },
            onBedtime = { page = Page.Bedtime },
            modifier = modifier,
        )

        Page.Pin -> ForgottenOnLeaving {
            val model = viewModel { PinViewModel(services) }
            val state by model.state.collectAsStateWithLifecycle()
            LaunchedEffect(state.saved) {
                if (state.saved) {
                    security.pinSaved()
                    home()
                }
            }
            PinPage(model, state, home, modifier)
        }

        Page.Pair -> ForgottenOnLeaving {
            PairPage(viewModel { PairViewModel(services, now) }, home, modifier)
        }

        // Not forgotten, so a save isn't cut off by going back.
        Page.Bedtime -> BedtimePage(viewModel { BedtimeViewModel(services) }, alertsOn, home, modifier)
    }
}

/** The page's view model, and any PIN or code in it, goes away with the page but survives a rotation. */
@Composable
private fun ForgottenOnLeaving(content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalViewModelStoreOwner provides rememberViewModelStoreOwner(), content = content)
}
