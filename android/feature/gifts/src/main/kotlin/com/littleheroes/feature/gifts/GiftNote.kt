package com.littleheroes.feature.gifts

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.littleheroes.core.data.Gift
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.StudioKind
import com.littleheroes.core.design.KidDialog
import com.littleheroes.core.design.KidSound
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.LocalKidSounds
import com.littleheroes.core.design.LocalReadAloud
import com.littleheroes.core.design.ReadAloudButton
import com.littleheroes.core.design.rememberReducedMotion
import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.KidQuietButton
import com.littleheroes.core.pictures.WebPicture
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.launch

/**
 * Says that a gift from a parent waits, and opens it. Takes no room when there is none.
 * Leave out [withGoals] on a page that shows the reached goals itself.
 */
@Composable
fun GiftNote(scope: KidScope, modifier: Modifier = Modifier, withGoals: Boolean = true) {
    val gifts by remember(scope) { scope.services.gifts.gifts(scope.kid.id).catch { emit(emptyList()) } }.collectAsStateWithLifecycle(emptyList())
    // Stays while its box is open, also after it has left the list.
    var shown by remember(scope) { mutableStateOf<Gift?>(null) }
    val next = gifts.firstOrNull { withGoals || !it.isForGoal }
    if (next != null) {
        val colors = MaterialTheme.colorScheme
        Surface(modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 8.dp), shape = MaterialTheme.shapes.large, color = colors.secondary) {
            Row(
                Modifier.clickable(role = Role.Button) { shown = next }.heightIn(min = 60.dp).padding(horizontal = 20.dp, vertical = 10.dp),
                Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
            ) {
                Icon(painterResource(R.drawable.gifts_box), null, Modifier.size(32.dp), tint = colors.onSecondary)
                Text(stringResource(R.string.gifts_waiting), Modifier.weight(1f), color = colors.onSecondary, style = KidType.card)
            }
        }
    }
    shown?.let { gift -> GiftBox(scope, gift) { shown = null } }
}

/** A closed box, and what is in it once the kid opens it. Keep it on the page until [onClose], also when the gift has left the lists. */
@Composable
fun GiftBox(scope: KidScope, gift: Gift, onClose: () -> Unit) {
    val work = rememberCoroutineScope()
    val sounds = LocalKidSounds.current
    val voice = LocalReadAloud.current
    var isOpen by remember(gift.id) { mutableStateOf(false) }
    var isBusy by remember(gift.id) { mutableStateOf(false) }
    var problem by remember(gift.id) { mutableStateOf<Int?>(null) }
    val colors = MaterialTheme.colorScheme
    val close = {
        voice.stop()
        onClose()
    }
    if (!isOpen) {
        KidDialog(stringResource(R.string.gifts_waiting), { if (!isBusy) close() }, text = stringResource(R.string.gifts_waiting_detail)) {
            Box(Modifier.size(180.dp).background(colors.secondary.copy(alpha = 0.22f), CircleShape), Alignment.Center) {
                Icon(painterResource(R.drawable.gifts_box), null, Modifier.size(112.dp), tint = colors.secondary)
            }
            problem?.let { Text(stringResource(it), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = KidType.body, textAlign = TextAlign.Center) }
            KidButton(stringResource(R.string.gifts_open), {
                isBusy = true
                problem = null
                work.launch {
                    try {
                        scope.services.gifts.open(scope.kid.id, gift)
                        sounds.play(KidSound.Open)
                        isOpen = true
                    } catch (e: HeroException) {
                        problem = if (e.reason == Reason.Offline) R.string.gifts_offline else R.string.gifts_problem
                    }
                    isBusy = false
                }
            }, busy = isBusy)
            KidQuietButton(stringResource(R.string.gifts_later), close, enabled = !isBusy)
        }
        return
    }
    val isStill = rememberReducedMotion()
    val size = remember { Animatable(if (isStill) 1f else 0.4f) }
    LaunchedEffect(Unit) { size.animateTo(1f, spring(Spring.DampingRatioMediumBouncy, Spring.StiffnessLow)) }
    KidDialog(gift.name, close, text = gift.story.ifBlank { null }) {
        WebPicture(gift.picture, null, Modifier.size(200.dp).graphicsLayer { scaleX = size.value; scaleY = size.value })
        if (gift.madeBy.isNotBlank()) Text(stringResource(R.string.gifts_from, gift.madeBy), style = KidType.body, color = colors.onSurfaceVariant)
        if (gift.voice.isNotBlank()) {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Text(stringResource(R.string.gifts_says, gift.voice), Modifier.weight(1f), style = KidType.body)
                ReadAloudButton(gift.voice)
            }
        }
        val (place, words) = when (gift.kind) {
            StudioKind.Weapon, StudioKind.Furniture, StudioKind.HeroGear, StudioKind.Badge, StudioKind.Trophy -> KidArea.HeroHq to R.string.gifts_see_hq
            StudioKind.Toy -> KidArea.Pets to R.string.gifts_play
            StudioKind.Snack -> KidArea.Pets to R.string.gifts_feed
            else -> KidArea.Pets to R.string.gifts_see_pets
        }
        if (scope.nav.isReady(place)) {
            KidButton(stringResource(words), {
                close()
                scope.nav.open(place)
            })
        }
        KidQuietButton(stringResource(R.string.gifts_done), close)
    }
}
