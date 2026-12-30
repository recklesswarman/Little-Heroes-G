package com.littleheroes.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.littleheroes.core.data.Account
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.KidProfile
import com.littleheroes.core.data.Player
import com.littleheroes.core.design.KidEmpty
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.SoundAndVoice
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.kid.KidAvatar
import com.littleheroes.core.pictures.KidQuietButton
import com.littleheroes.core.push.PushDestination
import com.littleheroes.core.push.PushRegistry
import com.littleheroes.feature.signin.KidJoinFlow
import kotlinx.coroutines.launch

/**
 * The kids' side: joining, choosing who plays, then the areas. A parent gets out of it with their PIN:
 * for good on their own device ([onParentIsHere]), and until it locks again on a kids' tablet.
 */
@Composable
internal fun KidApp(
    services: HeroServices,
    idleLock: IdleLock,
    onParentIsHere: () -> Unit,
    onChangeRole: () -> Unit,
    pushDestination: PushDestination? = null,
    onConsumePush: () -> Unit = {},
) {
    val account by services.account.account.collectAsStateWithLifecycle()
    val visiting by idleLock.visiting.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val context = LocalContext.current.applicationContext
    when (val current = account) {
        Account.Loading -> Loading()
        is Account.CantLoad -> KidEmpty(stringResource(R.string.kid_cant_load), stringResource(R.string.kid_cant_load_detail), Modifier.fillMaxSize())
        Account.SignedOut -> KidJoinFlow(services, onBack = onChangeRole)
        // The nameless account of a tablet that couldn't join would only confuse a parent's sign-in.
        is Account.NoHousehold -> KidJoinFlow(services, onBack = {
            scope.launch {
                try {
                    PushRegistry.unregisterBeforeSignOut(context, services)
                    services.account.signOut()
                } catch (_: HeroException) {
                    // It can still sign in with another account from there.
                }
                onChangeRole()
            }
        })
        is Account.Ready -> key(current.uid, current.householdCode) {
            when {
                !visiting -> SoundAndVoice { KidSide(services, idleLock::startVisit, pushDestination, onConsumePush) }
                current.isParent -> LaunchedEffect(Unit) { onParentIsHere() }
                else -> ParentTabs(services, current, idleLock, onOpenKids = idleLock::endVisit)
            }
        }
    }
}

@Composable
private fun KidSide(
    services: HeroServices,
    openParents: (kidId: String?) -> Unit,
    pushDestination: PushDestination?,
    onConsumePush: () -> Unit,
) {
    val player by services.kid.players.player.collectAsStateWithLifecycle()
    when (val now = player) {
        Player.Loading -> Loading()
        is Player.Nobody -> WhoIsPlaying(now.kids, services.kid.players::choose) { openParents(null) }
        is Player.Playing -> key(now.kid.id) { KidFrame(services, now.kid, openParents, pushDestination = pushDestination, onConsumePush = onConsumePush) }
    }
}

@Composable
private fun WhoIsPlaying(kids: List<KidProfile>, onPick: (kidId: String) -> Unit, openParents: () -> Unit) {
    val isPhone = isPhoneWindow()
    val gap = if (isPhone) 12.dp else 20.dp
    Column(
        Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(if (isPhone) 16.dp else 24.dp),
        verticalArrangement = Arrangement.spacedBy(if (isPhone) 18.dp else 28.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (kids.isEmpty()) {
            KidEmpty(stringResource(R.string.who_nobody), stringResource(R.string.who_nobody_detail))
        } else {
            Text(stringResource(R.string.who_is_playing), Modifier.semantics { heading() }, style = KidType.title, textAlign = TextAlign.Center)
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(gap, Alignment.CenterHorizontally),
                verticalArrangement = Arrangement.spacedBy(gap),
            ) {
                kids.forEach { kid -> KidChoice(kid, isPhone) { onPick(kid.id) } }
            }
        }
        KidQuietButton(stringResource(R.string.who_parents), openParents, Modifier.widthIn(max = 280.dp))
    }
}

/** On a phone two of them fit beside each other, and a long name gets smaller letters. */
@Composable
private fun KidChoice(kid: KidProfile, isPhone: Boolean, onPick: () -> Unit) {
    Surface(onPick, shape = MaterialTheme.shapes.extraLarge, color = MaterialTheme.colorScheme.surfaceContainer) {
        Column(
            if (isPhone) Modifier.width(156.dp).padding(14.dp) else Modifier.widthIn(min = 200.dp).padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(if (isPhone) 8.dp else 14.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            KidAvatar(kid, size = if (isPhone) 92.dp else 120.dp)
            if (isPhone) {
                Text(kid.name, autoSize = TextAutoSize.StepBased(12.sp, 22.sp, 1.sp), maxLines = 1, style = KidType.section)
            } else {
                Text(kid.name, style = KidType.title)
            }
        }
    }
}
