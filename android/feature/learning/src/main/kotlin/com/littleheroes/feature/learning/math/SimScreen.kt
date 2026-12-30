package com.littleheroes.feature.learning.math

import android.webkit.WebStorage
import android.webkit.WebView
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.kid.KidPage
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.KidQuietButton
import com.littleheroes.core.pictures.kidText
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.feature.learning.Panel
import com.littleheroes.feature.learning.R
import kotlinx.coroutines.delay

internal enum class SimState { Opening, Open, Lost }

/** A slow connection needs time for the 4 MB of a game, but a kid shouldn't wait forever. */
internal const val OPENING_MS = 30_000L

@Composable
internal fun SimScreen(scope: KidScope, sim: MathSim, onRace: () -> Unit) {
    var state by remember(sim) { mutableStateOf(SimState.Opening) }
    var tries by remember(sim) { mutableIntStateOf(0) }
    var isCounted by rememberSaveable(sim) { mutableStateOf(false) }
    LaunchedEffect(sim, tries) {
        delay(OPENING_MS)
        if (state == SimState.Opening) state = SimState.Lost
    }
    LaunchedEffect(state) {
        if (state != SimState.Open || isCounted) return@LaunchedEffect
        isCounted = true
        scope.services.kid.learning.openedMathGame(sim.id, sim.skills)
    }
    val title = stringResource(sim.title)
    KidPage(scope, title, Modifier.safeDrawingPadding()) {
        Box(Modifier.weight(1f).fillMaxWidth().clip(RoundedCornerShape(28.dp)).background(MaterialTheme.colorScheme.surfaceContainer)) {
            if (state != SimState.Lost) {
                // Unseen while it opens: a white page would flash.
                key(sim, tries) { Game(sim, { state = SimState.Open }, { state = SimState.Lost }, Modifier.fillMaxSize().alpha(if (state == SimState.Open) 1f else 0f)) }
            }
            if (state == SimState.Opening) {
                Panel(Modifier.fillMaxSize(), Arrangement.spacedBy(18.dp, Alignment.CenterVertically)) {
                    CircularProgressIndicator(Modifier.size(72.dp))
                    Text(stringResource(R.string.math_opening, title), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = kidTitle(if (isPhoneWindow()) 24.sp else 32.sp), textAlign = TextAlign.Center)
                    Text(stringResource(R.string.math_opening_text, scope.kid.name), style = kidText(21.sp), textAlign = TextAlign.Center)
                }
            }
            if (state == SimState.Lost) {
                Lost(title, onAgain = { tries++; state = SimState.Opening }, onRace)
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(KidIcons.Lock, null, Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(stringResource(R.string.math_credit_game), color = MaterialTheme.colorScheme.onSurfaceVariant, style = kidText(16.sp))
        }
    }
}

@Composable
private fun Game(sim: MathSim, onOpen: () -> Unit, onLost: () -> Unit, modifier: Modifier) {
    var view by remember { mutableStateOf<WebView?>(null) }
    // Its sounds and animations stop while the tablet is off.
    LifecycleEventEffect(Lifecycle.Event.ON_PAUSE) { view?.onPause() }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { view?.onResume() }
    AndroidView(
        { context -> simView(context, sim, onOpen, onLost).also { view = it; it.loadUrl(sim.address) } },
        modifier,
        onRelease = {
            it.stopLoading()
            it.destroy()
            WebStorage.getInstance().deleteOrigin("https://${MathSim.HOST}")
        },
    )
}

@Composable
private fun Lost(title: String, onAgain: () -> Unit, onRace: () -> Unit) {
    val isPhone = isPhoneWindow()
    val room = if (isPhone) Modifier.verticalScroll(rememberScrollState()) else Modifier
    Panel(Modifier.fillMaxSize().then(room), Arrangement.spacedBy(if (isPhone) 12.dp else 20.dp, Alignment.CenterVertically), 34.dp) {
        Box(Modifier.size(if (isPhone) 72.dp else 116.dp).background(MaterialTheme.colorScheme.secondary, CircleShape), Alignment.Center) {
            Icon(painterResource(R.drawable.learning_ic_lost), null, Modifier.size(if (isPhone) 38.dp else 62.dp), tint = Color(0xFF3A2400))
        }
        Text(stringResource(R.string.math_lost, title), Modifier.semantics { heading() }, style = kidTitle(if (isPhone) 24.sp else 36.sp), textAlign = TextAlign.Center)
        Text(stringResource(R.string.math_lost_text), Modifier.widthIn(max = 480.dp), style = kidText(if (isPhone) 18.sp else 21.sp), textAlign = TextAlign.Center)
        Column(Modifier.widthIn(max = 460.dp), Arrangement.spacedBy(14.dp)) {
            KidButton(stringResource(R.string.learning_try_again), onAgain)
            KidQuietButton(stringResource(R.string.math_race_button), onRace, icon = R.drawable.learning_ic_bolt)
        }
    }
}
