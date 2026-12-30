package com.littleheroes.core.kid

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.littleheroes.core.data.KidProfile
import com.littleheroes.core.data.PlayLock
import com.littleheroes.core.data.PlayTime
import com.littleheroes.core.data.level
import com.littleheroes.core.design.KidIconButton
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.PointsAndCoins
import com.littleheroes.core.design.isPhoneWindow

/** Optional Rex button shown in kid headers when Rex chat is ready. */
val LocalKidHeaderRex = staticCompositionLocalOf<(@Composable (KidScope) -> Unit)?> { null }

/**
 * A page with its title and the kid's points and coins. It keeps the same edges everywhere. The first page of a tab
 * has no Back button: give null for [onBack], and it shows who plays and the way to the parent's side instead.
 */
@Composable
fun KidPage(
    scope: KidScope,
    title: String,
    modifier: Modifier = Modifier,
    onBack: (() -> Unit)? = scope.nav::back,
    subtitle: String? = null,
    actions: @Composable () -> Unit = {},
    content: @Composable ColumnScope.() -> Unit,
) {
    val isPhone = isPhoneWindow()
    val start: @Composable RowScope.() -> Unit = {
        if (onBack != null) {
            KidIconButton(
                KidIcons.Back, stringResource(R.string.kid_back), onBack, Modifier.size(if (isPhone) 48.dp else 56.dp),
                color = MaterialTheme.colorScheme.onSurface, background = MaterialTheme.colorScheme.surfaceContainerHighest,
            )
        } else {
            val profile = stringResource(R.string.kid_open_profile)
            KidAvatar(
                scope.kid,
                Modifier.clip(CircleShape).clickable(role = Role.Button) { scope.nav.open(KidArea.Profile) }.semantics { contentDescription = profile },
                size = if (isPhone) 48.dp else 60.dp,
            )
        }
        Column {
            Text(title, Modifier.semantics { heading() }, style = if (isPhone) phoneTitle else KidType.title)
            if (subtitle != null) Text(subtitle, style = KidType.body, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
    val padding = if (isPhone) PaddingValues(horizontal = 16.dp, vertical = 10.dp) else PaddingValues(24.dp)
    Column(modifier.fillMaxSize().semantics { paneTitle = title }.padding(padding), Arrangement.spacedBy(if (isPhone) 10.dp else 16.dp)) {
        if (isPhone) PhoneHeader(scope, start, actions, hasParentsButton = onBack == null)
        else HeaderRow(
            start = start,
            end = {
                actions()
                KidBalance(scope)
                LocalKidHeaderRex.current?.invoke(scope)
                if (onBack == null) ParentsButton(scope)
            },
        )
        content()
    }
}

/** The top of the daily screen: who is playing, and the ways to Hero HQ and to the parent's side. */
@Composable
fun KidHomeHeader(scope: KidScope, modifier: Modifier = Modifier) {
    val wallet by remember(scope) { scope.services.kid.wallet }.collectAsStateWithLifecycle(null)
    val time by remember(scope) { scope.services.kid.playTime.playTime }.collectAsStateWithLifecycle(null)
    val colors = MaterialTheme.colorScheme
    val isPhone = isPhoneWindow()
    val start: @Composable RowScope.() -> Unit = {
        Row(
            Modifier.clip(MaterialTheme.shapes.large)
                .clickable(role = Role.Button, onClickLabel = stringResource(R.string.kid_open_profile)) { scope.nav.open(KidArea.Profile) }
                .padding(end = 12.dp),
            Arrangement.spacedBy(14.dp),
            Alignment.CenterVertically,
        ) {
            KidAvatar(scope.kid, size = if (isPhone) 48.dp else 60.dp)
            Column {
                Text(scope.kid.name, Modifier.semantics { heading() }, style = if (isPhone) phoneTitle else KidType.title)
                val words = listOfNotNull(
                    wallet?.let { stringResource(R.string.kid_level, it.level.level) },
                    time?.words(),
                ).joinToString()
                Text(words, style = KidType.body, color = colors.onSurfaceVariant)
            }
        }
    }
    val hq = @Composable {
        if (scope.nav.isReady(KidArea.HeroHq)) {
            KidIconButton(KidIcons.HeroHq, stringResource(R.string.kid_hero_hq), { scope.nav.open(KidArea.HeroHq) }, color = colors.primary)
        }
    }
    if (isPhone) PhoneHeader(scope, start, hq, hasParentsButton = true, modifier)
    else HeaderRow(
        modifier,
        start = start,
        end = {
            hq()
            PointsAndCoins(wallet?.goldPoints, wallet?.coins)
            LocalKidHeaderRex.current?.invoke(scope)
            ParentsButton(scope)
        },
    )
}

private val phoneTitle @Composable get() = KidType.title.copy(fontSize = 24.sp, lineHeight = 28.sp)

@Composable
private fun ParentsButton(scope: KidScope) = KidIconButton(KidIcons.Lock, stringResource(R.string.kid_parents), scope.nav::openParents)

/** Side by side, or below each other when the window is narrow or the text large. */
@Composable
private fun HeaderRow(modifier: Modifier = Modifier, start: @Composable RowScope.() -> Unit, end: @Composable () -> Unit) {
    FlowRow(
        modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalArrangement = Arrangement.spacedBy(12.dp),
        itemVerticalAlignment = Alignment.CenterVertically,
    ) {
        Row(Modifier.padding(end = 12.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically, start)
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
            itemVerticalAlignment = Alignment.CenterVertically,
        ) { end() }
    }
}

/** As low as it goes, to leave the room to the page: one row on a phone's side, and two upright. */
@Composable
private fun PhoneHeader(scope: KidScope, start: @Composable RowScope.() -> Unit, actions: @Composable () -> Unit, hasParentsButton: Boolean, modifier: Modifier = Modifier) {
    val window = LocalWindowInfo.current.containerDpSize
    val isOneRow = window.width > window.height
    val balance = @Composable {
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp), itemVerticalAlignment = Alignment.CenterVertically,
        ) {
            KidBalance(scope, isSmall = true)
            actions()
        }
    }
    Column(modifier, Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f), Arrangement.spacedBy(12.dp), Alignment.CenterVertically, start)
            if (isOneRow) balance()
            LocalKidHeaderRex.current?.invoke(scope)
            if (hasParentsButton) ParentsButton(scope)
        }
        if (!isOneRow) balance()
    }
}

/** The kid's gold points and coins, as the server knows them. */
@Composable
fun KidBalance(scope: KidScope, modifier: Modifier = Modifier, isSmall: Boolean = false) {
    val wallet by remember(scope) { scope.services.kid.wallet }.collectAsStateWithLifecycle(null)
    PointsAndCoins(wallet?.goldPoints, wallet?.coins, modifier, isSmall)
}

/** How long games are still open, or why they are closed. */
@Composable
fun PlayTime.words(): String = when (lock) {
    null -> pluralStringResource(R.plurals.kid_play_left, minutesLeft, minutesLeft)
    PlayLock.Bedtime -> stringResource(R.string.kid_play_bedtime)
    PlayLock.Paused -> stringResource(R.string.kid_play_paused)
    PlayLock.DailyLimit, PlayLock.NoMinutesLeft -> stringResource(R.string.kid_play_none)
}

/** The kid's picture, or their first letter while there is none. The name beside it says who it is. */
@Composable
fun KidAvatar(kid: KidProfile, modifier: Modifier = Modifier, size: Dp = 60.dp) {
    val colors = MaterialTheme.colorScheme
    // It keeps its size with large text, because the circle does too. The line's height is a share of
    // the letter's: two sizes of their own in sp are scaled differently, and the letter slips down.
    val letter = with(LocalDensity.current) { KidType.title.copy(fontSize = (size * 0.46f).toSp(), lineHeight = (1 / 0.46f).em) }
    Box(modifier.size(size).clip(CircleShape).background(colors.tertiary).clearAndSetSemantics {}, contentAlignment = Alignment.Center) {
        Text(kid.name.take(1).uppercase(), color = colors.surface, style = letter)
        kid.avatarUrl?.let { HeroPicture(it, Modifier.fillMaxSize()) }
    }
}
